package pe.pucp.aura.algoritmo.indoor

import kotlinx.serialization.Serializable
import pe.pucp.aura.algoritmo.comun.AngleMath
import pe.pucp.aura.algoritmo.comun.Posicion
import pe.pucp.aura.algoritmo.comun.Posicionado
import pe.pucp.aura.algoritmo.comun.Vector3
import kotlin.math.hypot

/**
 * Pipeline completo de geolocalización indoor, de la muestra cruda de sensores
 * a la posición (x, y, z) y el piso.
 *
 * Es el único punto donde se encadenan los algoritmos, y lo usan **tanto la
 * app de mapeo como la de navegación**. Eso no es comodidad sino requisito: un
 * mapa grabado con un rumbo y recorrido con otro no encaja. Si mañana se
 * cambia un parámetro, cambia para los dos a la vez.
 *
 * No depende de Android. La capa de sensores de cada plataforma sólo tiene que
 * traducir sus eventos a [Muestra] y llamar a los `procesar*`.
 *
 * ```
 *  giroscopio ──► guiñada (proyección sobre g) ──► − sesgo en reposo ──┐
 *                                                                        ├─► HeadingFusion ─► rumbo
 *  gravedad + campo ──► compás con inclinación ──► ¿campo perturbado? ──┘        │
 *                                                                                  │
 *  |aceleración lineal| ──► detector de pasos ──────── ──► Weinberg × factor ┴─► PDR (x, y)
 *
 *  aceleración vertical ──┐
 *                         ├─► AltitudeFusion ──► z continua          ┐
 *  barómetro ─────────────┴─► LevelDetector ──► evento_nivel (2 m) ──┴─► piso
 * ```
 *
 * Hilos: no es seguro para usar desde varios hilos a la vez. En Android se
 * alimenta desde el hilo de sensores y las acciones de la UI (fijar origen,
 * anclar) deben encauzarse por ese mismo hilo.
 */
class MotorInercial(config: Config = Config()) {

    enum class FuenteRumbo {
        /** Pipeline del documento: gestos + integrador + PI + complementario. */
        PROPIO,

        /** Rumbo ya fusionado por el sistema (Android: TYPE_ROTATION_VECTOR). */
        SISTEMA,
    }

    data class Config(
        val fuenteRumbo: FuenteRumbo = FuenteRumbo.PROPIO,
        /** Contar pasos con el detector por hardware en vez del propio. */
        val usarPasosDeHardware: Boolean = false,
        /** Coeficiente K de Weinberg, el que se calibra a mano en el mapeo. */
        val weinbergK: Double = 0.5,
        /** Constante de tiempo del filtro complementario del rumbo. (s) */
        val tau: Double = 1.0,
        /** Umbral del evento de cambio de piso. (m) — valor del documento. */
        val umbralNivel: Double = 2.0,
        /** Diferencia de altura a partir de la cual un anclaje implica otro piso. (m) */
        val toleranciaZ: Double = 2.0,
        /** Aprender el factor de zancada en cada referencia conocida. */
        val calibrarZancada: Boolean = true,
        /** Desconfiar del compás cuando el campo local está deformado. */
        val detectarPerturbacionMagnetica: Boolean = true,
        /** Aprender el sesgo del giroscopio estando quieto. */
        val estimarSesgoGiroscopio: Boolean = true,
        /**
         * Pasos seguidos, con ritmo de caminata, que hacen falta para empezar a
         * contar (ver [ConfirmadorPasos]). 1 = contar cada paso suelto.
         */
        val pasosParaConfirmar: Int = 3,
    )

    /** Muestra unificada de sensores, sin tipos de ninguna plataforma. */
    data class Muestra(
        /** Segundos, reloj monótono. */
        val timestamp: Double,
        /** Aceleración sin gravedad. (m/s²) */
        val aceleracionLineal: Vector3,
        /** Vector gravedad, convención de Android: (0, 0, +9.81) boca arriba. (m/s²) */
        val gravedad: Vector3,
        /** Velocidad angular, positiva antihoraria alrededor de cada eje. (rad/s) */
        val giroscopio: Vector3,
        /** Campo magnético, o null si todavía no llegó ninguna lectura. (µT) */
        val campoMagnetico: Vector3?,
        /** El sistema declara el magnetómetro sin calibrar. */
        val magnetometroNoCalibrado: Boolean = false,
        /** Rumbo del sistema, sólo si se usa [FuenteRumbo.SISTEMA]. (grados) */
        val rumboSistema: Double? = null,
    )

    sealed interface Evento {
        /** Se dio un paso y el PDR avanzó. */
        data class Paso(val longitud: Double, val rumbo: Double, val posicion: Posicion, val timestamp: Double) : Evento

        /** Se detectó un cambio de piso (el `evento_nivel` del documento). */
        data class CambioNivel(val deltaMetros: Double, val fuente: String, val timestamp: Double) : Evento
    }

    /** Receptor de eventos. Se invoca en el mismo hilo que los `procesar*`. */
    var alEvento: ((Evento) -> Unit)? = null

    /**
     * ¿El equipo tiene barómetro? Decide de dónde sale la Z: del filtro
     * continuo si lo hay, de saltos por doble integración si no.
     */
    var tieneBarometro: Boolean = false

    var config: Config = config
        set(valor) {
            field = valor
            aplicarConfig()
        }

    // --- Algoritmos. Públicos sólo para lectura desde la capa que los envuelve.
    val fusion = HeadingFusion()
    val pasos = StepDetector()
    val nivelBarometrico = LevelDetector()
    // Antes: AccelerometerLevelDetector (integraba sin parar: 30 pisos falsos el 7/10).
    val nivelInercial = DetectorAscensorInercial()
    val pdr = PdrTracker()
    val altura = AltitudeFusion()
    val sesgoGiro = SesgoGiroscopio()
    val perturbacion = PerturbacionMagnetica()
    val zancada = CalibradorZancada()
    val correctorRumbo = CorrectorRumboTramo()

    /**
     * Rumbo esperado según el mapa. Lo fija el navegador al empezar una ruta y
     * lo quita al cancelarla. Mientras sea null (app de mapeo, sin ruta) los
     * pasos se proyectan con el rumbo fusionado sin tocar, como antes.
     */
    var referenciaRumbo: ReferenciaRumbo? = null

    /** Rumbo fusionado, sin la corrección por tramo. (grados) */
    var rumboEfectivo: Double = 0.0
        private set

    /**
     * Rumbo con que se proyectan los pasos en navegación: el fusionado más el
     * desfase aprendido por [correctorRumbo]. Es el que debe recibir el
     * seguidor de ruta. Sin referencia es igual a [rumboEfectivo].
     */
    val rumboNavegacion: Double
        get() = if (referenciaRumbo == null) rumboEfectivo else correctorRumbo.aplicar(rumboEfectivo)

    var ultimaLongitudPaso: Double = 0.0
        private set

    var pasosHardware: Int = 0
        private set

    /** ¿El compás está perturbado o descalibrado ahora mismo? */
    var campoPerturbado: Boolean = false
        private set

    /** Rumbo del sistema de la última muestra, para mostrarlo como contraste. */
    var rumboSistema: Double = 0.0
        private set

    /**
     * ¿Ya hay un rumbo con sentido? Antes de la primera lectura del compás (o
     * del rumbo del sistema) [rumboEfectivo] vale 0° por omisión, que no es
     * "norte" sino "no se sabe". Sobrevive a [iniciarEn]: el rumbo sigue
     * siendo válido aunque se fije una posición nueva.
     */
    var rumboConocido: Boolean = false
        private set

    /** El rumbo actual si se conoce, o null. Para indicaciones relativas al usuario. */
    fun rumboSiConocido(): Double? = if (rumboConocido) rumboNavegacion else null

    /** Última altitud barométrica recibida, en la escala de la referencia. */
    var ultimaAltitudBarometrica: Double? = null
        private set

    private var ultimoTimestamp: Double? = null
    private var ultimoTimestampNivel: Double? = null

    /**
     * Lecturas barométricas a ignorar tras arrancar en un punto. Una lectura
     * calculada con la referencia vieja puede estar esperando turno justo
     * cuando se reinicia; si fuese la primera que ve el filtro de altura, lo
     * inicializaría con el desnivel del tramo anterior. Descartar una no cuesta
     * nada: la capa de sensores no entrega otra hasta consolidar la referencia
     * nueva.
     */
    private var barometricasADescartar = 0
    private var ultimaReferencia: Posicionado? = null

    init {
        aplicarConfig()
    }

    // ---------- Arranque y referencias ----------

    /**
     * Fija el (0,0,0) de la zona donde está parado el usuario. Es el
     * `reset_origen` del documento, y lo que usa el modo mapeo.
     *
     * La capa de sensores debe reiniciar además su referencia barométrica en el
     * mismo momento.
     */
    fun fijarOrigen() = iniciarEn(Posicion.ORIGEN, 0)

    /**
     * Arranca el seguimiento sobre un punto conocido del mapa: la puerta por la
     * que se entra a la estación, en la navegación.
     *
     * La capa de sensores debe reiniciar además su referencia barométrica en el
     * mismo momento.
     */
    fun iniciarEn(punto: Posicionado, nivel: Int) {
        pdr.fijarEn(punto, nivel)
        pasos.reset()
        fusion.reset(rumboEfectivo)
        nivelBarometrico.resetReference()
        nivelInercial.reset()
        confirmador.reset()
        altura.reset(punto.z)
        sesgoGiro.reset()
        zancada.reiniciarTramo()
        correctorRumbo.reset()
        ultimaReferencia = Posicion(punto.x, punto.y, punto.z)
        ultimaAltitudBarometrica = null
        barometricasADescartar = 1
        pasosHardware = 0
        ultimaLongitudPaso = 0.0
    }

    /** Vuelve todo a cero, incluido el factor de zancada aprendido. */
    fun reiniciar() {
        pdr.reset()
        pasos.reset()
        fusion.reset()
        nivelBarometrico.resetReference()
        nivelInercial.reset()
        confirmador.reset()
        altura.reset()
        sesgoGiro.reset()
        perturbacion.reset()
        zancada.reset()
        correctorRumbo.reset()
        rumboConocido = false
        ultimoTimestamp = null
        ultimoTimestampNivel = null
        ultimaReferencia = null
        ultimaAltitudBarometrica = null
        pasosHardware = 0
        ultimaLongitudPaso = 0.0
    }

    /**
     * El usuario confirma que está parado sobre un punto de posición conocida.
     *
     * Corrige x, y, z y el piso, reajusta la referencia barométrica (que es lo
     * que quita la deriva meteorológica) y, si el tramo desde la referencia
     * anterior era largo y recto, calibra la zancada.
     *
     * @param nivel piso del punto, si se conoce.
     */
    fun anclar(punto: Posicionado, nivel: Int?) {
        registrarReferencia(punto)
        pdr.anclarA(punto, config.toleranciaZ, nivel)
        if (tieneBarometro) altura.anclarA(punto.z, ultimaAltitudBarometrica)
        nivelBarometrico.resetReference()
    }

    /**
     * Corrección de posición de baja confianza (p. ej. un letrero leído a
     * varios metros): mueve el plano y corta el tramo de calibración, de modo
     * que ni este punto ni el siguiente calibran la zancada contra él.
     */
    fun corregirPlanoSinCalibrar(dx: Double, dy: Double) {
        zancada.reiniciarTramo()
        ultimaReferencia = null
        pdr.desplazar(dx, dy)
    }

    /**
     * Una referencia de posición conocida que no es un anclaje completo: por
     * ejemplo, una esquina del pasillo reconocida por el giro. Calibra la
     * zancada y corrige el plano, pero no toca la altura ni el piso.
     *
     * El desplazamiento se da aparte en vez de "llevar la posición al punto"
     * porque la esquina se reconoce uno o dos segundos después de doblarla: la
     * posición actual ya está un par de metros más allá, y lo que hay que
     * mover es el lugar donde se dobló.
     */
    fun referenciaEnPlano(punto: Posicionado, dx: Double, dy: Double, instante: Double = Double.POSITIVE_INFINITY) {
        registrarReferencia(punto, instante)
        pdr.desplazar(dx, dy)
    }

    /**
     * Confirma un cambio de piso. Con barómetro la altura ya se movió sola y
     * sólo se anota el piso; sin barómetro el salto es la única fuente de
     * altura y se aplica.
     */
    fun aplicarCambioNivel(delta: Double) {
        if (tieneBarometro) pdr.registrarCambioNivel(delta) else pdr.aplicarCambioNivel(delta)
    }

    // ---------- Procesamiento ----------

    /** Procesa una muestra de sensores inerciales. Llamar a tasa completa (~50 Hz). */
    fun procesarMuestra(m: Muestra) {
        val t = m.timestamp
        val dt = ultimoTimestamp?.let { t - it } ?: 0.0
        ultimoTimestamp = t
        val aceleracion = m.aceleracionLineal.magnitude

        // --- Guiñada alrededor de la vertical real, sin sesgo, a tasa completa.
        if (dt > 0 && dt < 0.5) {
            var tasa = HeadingFusion.tasaDeGuinada(m.giroscopio, m.gravedad)
            if (config.estimarSesgoGiroscopio) tasa = sesgoGiro.corregir(tasa, aceleracion, dt, t)
            fusion.integrateGyro(tasa, dt)
        }

        // --- Compás con inclinación, y su fiabilidad.
        var deformado = false
        m.campoMagnetico?.let { campo ->
            if (config.detectarPerturbacionMagnetica && perturbacion.procesar(campo, m.gravedad)) {
                deformado = true
            }
            fusion.updateGestureSolution(HeadingFusion.gestureSolution(m.gravedad, campo))
        }
        campoPerturbado = deformado || m.magnetometroNoCalibrado

        // --- Corrección PI + complementario, a su propio ritmo. Descalibrado:
        // menos peso al compás. Campo deformado: se ignora el compás.
        fusion.correct(t, aceleracion, m.magnetometroNoCalibrado, compassInvalid = deformado)

        m.rumboSistema?.let { rumboSistema = it }
        rumboEfectivo = when (config.fuenteRumbo) {
            FuenteRumbo.PROPIO -> fusion.heading
            FuenteRumbo.SISTEMA -> m.rumboSistema ?: fusion.heading
        }
        if (fusion.gestureHeading != null ||
            (config.fuenteRumbo == FuenteRumbo.SISTEMA && m.rumboSistema != null)
        ) {
            rumboConocido = true
        }

        // --- Pasos.
        if (!config.usarPasosDeHardware) {
            pasos.process(aceleracion, t)?.let { aplicarPaso(it.length, t) }
        } else {
            pasos.acumular(aceleracion)
        }

        // --- Eje Z.
        val aVertical = m.aceleracionLineal.proyectarSobre(m.gravedad)
        if (tieneBarometro) {
            altura.procesarAceleracion(aVertical, t)
            pdr.actualizarAltura(altura.altitud)
        } else {
            val dtNivel = ultimoTimestampNivel?.let { t - it } ?: 0.0
            ultimoTimestampNivel = t
            if (dtNivel > 0 && dtNivel < 0.5) {
                nivelInercial.process(aVertical, dtNivel, t)?.let {
                    alEvento?.invoke(Evento.CambioNivel(it, "acelerómetro (sin barómetro)", t))
                }
            }
        }
    }

    /**
     * Procesa una altitud barométrica ya convertida a metros y relativa a la
     * referencia de la zona.
     */
    fun procesarAltitudBarometrica(altitud: Double, timestamp: Double) {
        if (!altitud.isFinite()) return
        if (barometricasADescartar > 0) {
            barometricasADescartar--
            return
        }
        ultimaAltitudBarometrica = altitud
        altura.procesarBarometro(altitud, timestamp)
        pdr.actualizarAltura(altura.altitud)
        nivelBarometrico.process(altitud, timestamp)?.let { evento ->
            alEvento?.invoke(Evento.CambioNivel(evento.deltaMeters, "barómetro", timestamp))
        }
    }

    /** Un evento del detector de pasos por hardware (TYPE_STEP_DETECTOR). */
    fun procesarPasoHardware(timestamp: Double) {
        pasosHardware++
        if (!config.usarPasosDeHardware) return
        aplicarPaso(pasos.lengthForExternalStep(timestamp).length, timestamp)
    }

    // ---------- Lectura ----------

    /** Posición con que se debe guardar un punto: la Z consolidada, no la instantánea. */
    fun posicionParaGuardar(): Posicion {
        val p = pdr.posicion
        return if (tieneBarometro) p.copy(z = altura.alturaEstable()) else p
    }

    fun instantanea(): EstadoInercial = EstadoInercial(
        x = pdr.posicion.x,
        y = pdr.posicion.y,
        z = pdr.posicion.z,
        nivel = pdr.nivel,
        posicionFijada = pdr.origenFijado,
        rumbo = AngleMath.normalize(rumboEfectivo),
        rumboCompas = fusion.gestureHeading,
        rumboGiroscopio = fusion.gyroHeading,
        rumboSistema = rumboSistema,
        tauEfectivo = fusion.effectiveTau,
        pasos = pasos.stepCount,
        pasosHardware = pasosHardware,
        longitudUltimoPaso = ultimaLongitudPaso,
        factorZancada = zancada.factor,
        campoPerturbado = campoPerturbado,
        sesgoGiroscopio = sesgoGiro.sesgo + fusion.sesgoEstimado,
        altitudRelativa = altura.altitud,
        zEstable = if (tieneBarometro) altura.alturaEstable() else pdr.posicion.z,
        incertidumbreZ = altura.incertidumbre,
        alturaAsentada = altura.alturaAsentada(),
        enMovimientoVertical = altura.enMovimientoVertical,
        derivaBarometrica = altura.sesgoBarometro,
        tieneBarometro = tieneBarometro,
        rumboNavegacion = AngleMath.normalize(rumboNavegacion),
        desfaseRumbo = correctorRumbo.desfase,
        compuertaCompas = fusion.compuertaActiva,
    )

    // ---------- Interno ----------

    private val confirmador by lazy { ConfirmadorPasos(pasosParaConfirmar = config.pasosParaConfirmar) }

    /** Pasos descartados por no ser parte de una caminata (movimientos del celular). */
    val pasosDescartados: Int get() = confirmador.descartados

    private fun aplicarPaso(longitudBase: Double, timestamp: Double) {
        val confirmados = confirmador.ofrecer(ConfirmadorPasos.Candidato(longitudBase, rumboEfectivo, timestamp))
        for (c in confirmados) aplicarPasoConfirmado(c.longitud, c.rumbo, c.timestamp)
    }

    private fun aplicarPasoConfirmado(longitudBase: Double, rumboCrudo: Double, timestamp: Double) {
        val longitud = if (config.calibrarZancada) longitudBase * zancada.factor else longitudBase
        // En navegación, el rumbo del paso lleva el desfase aprendido contra el
        // mapa; la referencia se pide en la posición de antes del paso. El
        // ConfirmadorPasos entrega los pasos con el rumbo que tenían al darse,
        // así que se corrige aquí, sobre el paso ya confirmado.
        val referencia = referenciaRumbo
        val rumbo = if (referencia == null) {
            rumboCrudo
        } else {
            correctorRumbo.alPaso(rumboCrudo, referencia.rumboEn(pdr.posicion, pdr.nivel))
        }
        pdr.aplicarPaso(longitud, rumbo)
        zancada.registrarPaso(longitud, rumbo, timestamp)
        ultimaLongitudPaso = longitud
        alEvento?.invoke(Evento.Paso(longitud, rumbo, pdr.posicion, timestamp))
    }

    private fun registrarReferencia(punto: Posicionado, instante: Double = Double.POSITIVE_INFINITY) {
        val anterior = ultimaReferencia
        if (config.calibrarZancada && anterior != null) {
            zancada.cerrarTramo(hypot(punto.x - anterior.x, punto.y - anterior.y), instante)
        } else {
            zancada.reiniciarTramo()
        }
        ultimaReferencia = Posicion(punto.x, punto.y, punto.z)
    }

    private fun aplicarConfig() {
        fusion.config.tau = config.tau
        pasos.config.weinbergK = config.weinbergK
        // Umbral propio: NO la tolerancia del emparejador de puntos.
        nivelBarometrico.config.threshold = config.umbralNivel
    }
}

/**
 * Instantánea del estado indoor, lista para la UI o para serializar a JSON
 * hacia un frontend en otra tecnología.
 */
@Serializable
data class EstadoInercial(
    val x: Double = 0.0,
    val y: Double = 0.0,
    val z: Double = 0.0,
    /** Piso respecto del origen de la zona. */
    val nivel: Int = 0,
    val posicionFijada: Boolean = false,
    /** Rumbo con que se proyectan los pasos. (grados, 0 = norte magnético) */
    val rumbo: Double = 0.0,
    /** θ_a, el compás con inclinación. */
    val rumboCompas: Double? = null,
    /** θ_g, el integrador del giroscopio. */
    val rumboGiroscopio: Double = 0.0,
    /** Rumbo fusionado por el sistema operativo, como contraste. */
    val rumboSistema: Double = 0.0,
    val tauEfectivo: Double = 1.0,
    val pasos: Int = 0,
    val pasosHardware: Int = 0,
    val longitudUltimoPaso: Double = 0.0,
    /** Factor de zancada aprendido para este usuario. */
    val factorZancada: Double = 1.0,
    /** El compás no es fiable ahora (estructura metálica cerca). */
    val campoPerturbado: Boolean = false,
    /** Sesgo total estimado del giroscopio. (°/s) */
    val sesgoGiroscopio: Double = 0.0,
    val altitudRelativa: Double = 0.0,
    /** Altura consolidada con la que se guardaría un punto. */
    val zEstable: Double = 0.0,
    val incertidumbreZ: Double = 0.0,
    val alturaAsentada: Boolean = false,
    val enMovimientoVertical: Boolean = false,
    val derivaBarometrica: Double = 0.0,
    val tieneBarometro: Boolean = false,
    /** Rumbo con que se proyectan los pasos en navegación (fusionado + desfase). */
    val rumboNavegacion: Double = 0.0,
    /** Desfase aprendido contra el mapa por el corrector de tramo recto. (grados) */
    val desfaseRumbo: Double = 0.0,
    /** La última corrección del compás se descartó por la compuerta de innovación. */
    val compuertaCompas: Boolean = false,
)
