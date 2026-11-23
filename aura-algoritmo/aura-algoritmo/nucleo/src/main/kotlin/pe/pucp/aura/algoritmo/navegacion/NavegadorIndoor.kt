package pe.pucp.aura.algoritmo.navegacion

import pe.pucp.aura.algoritmo.campo.Confianza
import pe.pucp.aura.algoritmo.campo.GuiaCampo
import pe.pucp.aura.algoritmo.comun.Posicion
import pe.pucp.aura.algoritmo.indoor.MotorInercial
import pe.pucp.aura.algoritmo.indoor.ReferenciaRumbo
import pe.pucp.aura.algoritmo.mapa.Mapa
import pe.pucp.aura.algoritmo.mapa.PointMatcher
import pe.pucp.aura.algoritmo.mapa.Zona
import pe.pucp.aura.algoritmo.ruta.PlanificadorRuta
import pe.pucp.aura.algoritmo.ruta.PuntoRuta
import pe.pucp.aura.algoritmo.ruta.RutaCalculada
import pe.pucp.aura.algoritmo.ruta.SeguidorRuta
import kotlin.math.abs
import kotlin.math.roundToInt

/** Fuente de un cambio de piso deducido por el mapa (ruta), no por sensores. */
const val FUENTE_MAPA = "mapa"

/**
 * Núcleo de la navegación indoor: une el [MotorInercial] (dónde está el
 * usuario), el mapa (qué hay), el [PlanificadorRuta] (cómo llegar) y el
 * [SeguidorRuta] (cómo va), y realimenta al motor con lo que el mapa enseña.
 *
 * No depende de Android. El orquestador de cada plataforma le pasa las muestras
 * de sensores al [motor] y escucha [alEvento]; todo lo demás pasa aquí.
 *
 * Flujo típico:
 *
 * ```
 * navegador.cargarMapaJson(json)
 * navegador.seleccionarZona(centroId, zonaId)
 * navegador.iniciarEn(idEntrada)        // "estoy en la puerta 1"
 * navegador.navegarA(idDestino)         // calcula la ruta y empieza a guiar
 * // ... cada paso del usuario llega solo desde el motor ...
 * ```
 */
class NavegadorIndoor(
    val motor: MotorInercial = MotorInercial(),
    var config: Config = Config(),
) {

    data class Config(
        /** Recalcular la ruta sola al detectar un desvío. */
        val recalcularAutomaticamente: Boolean = true,
        /** Desvíos tras los que se sugiere pedir ayuda (contingencias del documento). */
        val maxDesvios: Int = 3,
        /** Aplicar al PDR las correcciones que propone el seguidor. */
        val corregirConMapa: Boolean = true,
        /** Deducir el piso comparando la altura con la de los puntos del mapa. */
        val inferirNivelPorAltura: Boolean = true,
        /** Confirmar solos los cambios de piso (en navegación no hay quien los confirme). */
        val confirmarNivelesAutomaticamente: Boolean = true,
        /** Radio para informar el punto guardado más cercano. (m) */
        val radioPuntoCercano: Double = 5.0,
        /**
         * Corregir el desfase persistente del rumbo contra el rumbo de los
         * tramos rectos de la ruta (CorrectorRumboTramo). Sólo en navegación;
         * la app de mapeo graba con el rumbo crudo. false = como antes.
         */
        val corregirRumboConMapa: Boolean = true,
        val planificador: PlanificadorRuta.Config = PlanificadorRuta.Config(),
        val seguidor: SeguidorRuta.Config = SeguidorRuta.Config(),
        /**
         * Navegación por campo (pérdida de progreso en vez de distancia a la
         * línea). Por defecto se activa sola en las zonas cuyo mapa trae
         * `ancho` en las conexiones (Estación Central); en las demás todo
         * sigue como antes.
         */
        val campo: GuiaCampo.Config = GuiaCampo.Config(),
        /**
         * Tras un recálculo, no anunciar «Ruta recalculada» ni repetir la
         * indicación de inicio: la ruta nueva se guía en silencio hasta su
         * próxima maniobra. Con el campo activo es siempre así, porque el
         * aviso de desvío ya dice hacia dónde girar.
         */
        val recalculoSilencioso: Boolean = false,
    )

    /** Receptor de eventos. Se invoca en el hilo que alimenta al motor. */
    var alEvento: ((EventoAura) -> Unit)? = null

    var mapa: Mapa = Mapa()
        private set
    var centroId: String? = null
        private set
    var zonaId: String? = null
        private set

    val zona: Zona?
        get() = mapa.centros.firstOrNull { it.id == centroId }?.zonas?.firstOrNull { it.id == zonaId }

    var ruta: RutaCalculada? = null
        private set

    private var seguidor: SeguidorRuta? = null
    private var ultima: SeguidorRuta.Actualizacion? = null
    private var guia: GuiaCampo? = null
    private var lecturaCampo: GuiaCampo.Lectura? = null
    private var desvios = 0
    private var error: String? = null
    private val planificador get() = PlanificadorRuta(config.planificador)

    init {
        motor.alEvento = ::alEventoMotor
    }

    // ---------- Mapa y zona ----------

    fun cargarMapa(nuevo: Mapa) {
        mapa = nuevo
        guia = null
        cancelarNavegacion()
        // Si la zona elegida ya no existe en el mapa nuevo, se suelta.
        if (zona == null) {
            centroId = null
            zonaId = null
        }
    }

    /** Carga el `aura_mapas.json` exportado por la app de mapeo. */
    fun cargarMapaJson(json: String): Mapa = Mapa.desdeJson(json).also { cargarMapa(it) }

    fun seleccionarZona(centroId: String, zonaId: String): Boolean {
        val existe = mapa.centros.firstOrNull { it.id == centroId }?.zonas?.any { it.id == zonaId } == true
        if (!existe) {
            error = "No existe la zona $zonaId en el centro $centroId."
            return false
        }
        if (centroId != this.centroId || zonaId != this.zonaId) {
            cancelarNavegacion()
            guia = null
        }
        this.centroId = centroId
        this.zonaId = zonaId
        error = null
        return true
    }

    /** Los puntos de la zona, tal como el frontend los debe ofrecer para elegir. */
    fun puntosSeleccionables(): List<PuntoRuta> =
        zona?.puntos?.map { PlanificadorRuta.aPuntoRuta(it) }.orEmpty()

    // ---------- Posición ----------

    /**
     * El usuario está parado sobre un punto guardado (la entrada por la que
     * ingresa). Arranca ahí el PDR. Es el `reset_origen` del documento.
     *
     * La capa de sensores debe reiniciar su referencia barométrica en el mismo
     * momento.
     */
    fun iniciarEn(puntoId: String): Boolean {
        val punto = zona?.punto(puntoId) ?: run {
            error = "No existe el punto $puntoId en la zona elegida."
            return false
        }
        motor.iniciarEn(punto, punto.nivel)
        error = null
        return true
    }

    /**
     * El usuario confirma que está sobre un punto guardado ("estoy aquí").
     * Corrige la posición, la altura y el piso, y calibra la zancada.
     */
    fun confirmarPosicion(puntoId: String): Boolean {
        val punto = zona?.punto(puntoId) ?: return false
        if (!motor.pdr.origenFijado) {
            motor.iniciarEn(punto, punto.nivel)
        } else {
            motor.anclar(punto, punto.nivel)
        }
        // Con la posición corregida, la ruta vigente se recalcula desde aquí.
        guia?.detector?.olvidarPosicionAnterior()
        ruta?.let { if (seguidor != null) navegarA(it.destino.id ?: return@let) }
        return true
    }

    /**
     * Un letrero del punto [puntoId] se leyó desde unos [distanciaM] metros
     * (la app la estima por el tamaño del letrero en la imagen).
     *
     * A diferencia de [confirmarPosicion], que pone a la persona **sobre** el
     * punto y calibra la zancada:
     *  - la ubica [distanciaM] metros antes del punto, sobre el camino por el
     *    que viene (la ruta caminable desde su posición estimada);
     *  - si [soloALoLargo], corrige sólo el avance a lo largo de ese camino y
     *    deja el error de costado al seguidor;
     *  - no calibra la zancada: una distancia estimada a ojo de cámara
     *    sesgaría el factor de la persona;
     *  - no recalcula la ruta ni dice nada (el frontend puede vibrar).
     *
     * @return el desplazamiento aplicado (dx, dy), o null si no se pudo.
     */
    fun confirmarPosicionPorLetrero(
        puntoId: String,
        distanciaM: Double = 3.0,
        soloALoLargo: Boolean = true,
    ): Pair<Double, Double>? {
        val z = zona ?: return null
        val punto = z.punto(puntoId) ?: return null
        if (!motor.pdr.origenFijado) {
            motor.iniciarEn(punto, punto.nivel)
            return 0.0 to 0.0
        }
        val actual = motor.pdr.posicion
        val camino = planificador.desdePosicion(
            centroId!!, z, actual, motor.pdr.nivel, puntoId, null,
        ) as? PlanificadorRuta.Resultado.Ok
        val (ex, ey, tx, ty) = if (camino != null && camino.ruta.puntos.size >= 2) {
            puntoAntesDelFinal(camino.ruta, distanciaM)
        } else {
            listOf(punto.x, punto.y, 0.0, 0.0)
        }
        var dx = ex - actual.x
        var dy = ey - actual.y
        if (soloALoLargo && (tx != 0.0 || ty != 0.0)) {
            val a = dx * tx + dy * ty
            dx = a * tx
            dy = a * ty
        }
        motor.corregirPlanoSinCalibrar(dx, dy)
        guia?.detector?.olvidarPosicionAnterior()
        return dx to dy
    }

    /** Punto a [d] metros antes del final de la ruta, y la dirección unitaria del camino allí. */
    private fun puntoAntesDelFinal(r: RutaCalculada, d: Double): List<Double> {
        var resta = d
        for (i in r.puntos.size - 1 downTo 1) {
            val b = r.puntos[i]
            val a = r.puntos[i - 1]
            val largo = kotlin.math.hypot(b.x - a.x, b.y - a.y)
            if (largo < 1e-6) continue
            val tx = (b.x - a.x) / largo
            val ty = (b.y - a.y) / largo
            if (resta <= largo || i == 1) {
                val s = minOf(resta, largo)
                return listOf(b.x - tx * s, b.y - ty * s, tx, ty)
            }
            resta -= largo
        }
        val f = r.puntos.last()
        return listOf(f.x, f.y, 0.0, 0.0)
    }

    // ---------- Rutas ----------

    /** Punto de entrada único desde el frontend (plantilla de selección). */
    fun resolver(solicitud: SolicitudRuta): PlanificadorRuta.Resultado {
        if (!seleccionarZona(solicitud.centroId, solicitud.zonaId)) {
            return PlanificadorRuta.Resultado.Error(
                PlanificadorRuta.MotivoSinRuta.PUNTO_INEXISTENTE, error ?: "Zona inexistente.",
            )
        }
        val origen = solicitud.origenId
        return when {
            solicitud.navegar && origen != null -> navegarDesde(origen, solicitud.destinoId)
            solicitud.navegar -> navegarA(solicitud.destinoId)
            origen != null -> calcularRutaEntre(origen, solicitud.destinoId)
            else -> calcularRuta(solicitud.destinoId)
        }
    }

    /** Vista previa desde la posición actual, sin empezar a guiar. */
    fun calcularRuta(destinoId: String): PlanificadorRuta.Resultado {
        val z = zona ?: return sinZona()
        if (!motor.pdr.origenFijado) {
            return registrar(
                PlanificadorRuta.Resultado.Error(
                    PlanificadorRuta.MotivoSinRuta.SIN_POSICION,
                    "Todavía no se sabe dónde estás. Indica el punto por el que entras (iniciarEn).",
                )
            )
        }
        return registrar(
            planificador.desdePosicion(
                centroId!!, z, motor.pdr.posicion, motor.pdr.nivel, destinoId, motor.rumboSiConocido(),
            )
        )
    }

    /** Vista previa entre dos puntos guardados. */
    fun calcularRutaEntre(origenId: String, destinoId: String): PlanificadorRuta.Resultado {
        val z = zona ?: return sinZona()
        return registrar(planificador.entrePuntos(centroId!!, z, origenId, destinoId))
    }

    /** Calcula la ruta desde la posición actual y empieza a guiar. */
    fun navegarA(destinoId: String): PlanificadorRuta.Resultado {
        val resultado = calcularRuta(destinoId)
        if (resultado is PlanificadorRuta.Resultado.Ok) empezar(resultado.ruta, recalculada = false)
        return resultado
    }

    /** El usuario está en [origenId]: arranca el PDR ahí y guía hasta el destino. */
    fun navegarDesde(origenId: String, destinoId: String): PlanificadorRuta.Resultado {
        if (!iniciarEn(origenId)) {
            return registrar(
                PlanificadorRuta.Resultado.Error(
                    PlanificadorRuta.MotivoSinRuta.PUNTO_INEXISTENTE, error ?: "Origen inexistente.",
                )
            )
        }
        val z = zona ?: return sinZona()
        // Desde un punto guardado se planifica entre puntos: la ruta sale del
        // punto y no de su proyección.
        val resultado = registrar(planificador.entrePuntos(centroId!!, z, origenId, destinoId, motor.rumboSiConocido()))
        if (resultado is PlanificadorRuta.Resultado.Ok) empezar(resultado.ruta, recalculada = false)
        return resultado
    }

    fun cancelarNavegacion() {
        motor.referenciaRumbo = null
        guia?.soltar()
        lecturaCampo = null
        seguidor = null
        ultima = null
        desvios = 0
    }

    // ---------- Estado ----------

    fun estado(): EstadoNavegacion {
        val inercial = motor.instantanea()
        val act = ultima
        return EstadoNavegacion(
            centroId = centroId,
            zonaId = zonaId,
            inercial = inercial,
            puntoCercano = puntoCercano(),
            navegando = seguidor != null && act?.llegada != true,
            ruta = ruta,
            progresoM = act?.progresoM ?: 0.0,
            restanteM = act?.restanteM ?: ruta?.distanciaTotalM,
            // Navegando, la primera (INICIO) ya se anunció al empezar; en vista
            // previa el frontend muestra la lista completa y no hay "siguiente".
            siguienteIndicacion = act?.siguienteIndicacion
                ?: if (seguidor != null) ruta?.indicaciones?.getOrNull(1) else null,
            distanciaASiguienteM = act?.distanciaASiguienteM,
            xEnRuta = act?.posicionEnRuta?.x,
            yEnRuta = act?.posicionEnRuta?.y,
            errorLateralM = act?.errorLateralM,
            desviado = act?.desviado ?: false,
            desviosAcumulados = desvios,
            llegada = act?.llegada ?: false,
            error = error,
            confianza = confianza(act),
            campoActivo = seguidor != null && guia?.campo != null,
            distanciaCaminableM = lecturaCampo?.consulta?.t?.takeIf { it.isFinite() },
            perdidaProgresoM = lecturaCampo?.resultado?.perdidaM,
            rumboSugerido = lecturaCampo?.consulta?.rumbo,
        )
    }

    // ---------- Interno ----------

    /**
     * Estado de confianza. Con el campo, lo decide el detector de progreso;
     * sin él, la distancia a la ruta: dentro del corredor del seguidor, en
     * ruta; fuera pero sin desvío declarado todavía, dudoso.
     */
    private fun confianza(act: SeguidorRuta.Actualizacion?): Confianza {
        lecturaCampo?.let { return it.resultado.confianza }
        if (act == null) return Confianza.EN_RUTA
        return when {
            act.desviado -> Confianza.DESVIADO
            act.errorLateralM > config.seguidor.anchoCorredor -> Confianza.DUDOSO
            else -> Confianza.EN_RUTA
        }
    }

    /** Guía por campo de la zona elegida, si corresponde (se construye una vez por zona). */
    private fun guiaParaZona(): GuiaCampo? {
        val z = zona ?: return null
        if (!GuiaCampo.aplica(z, config.campo.modo)) return null
        val g = guia
        if (g != null && g.zona.id == z.id) return g
        return GuiaCampo(z, config.campo).also { guia = it }
    }

    private fun empezar(nueva: RutaCalculada, recalculada: Boolean, silencioso: Boolean = false) {
        if (!recalculada) {
            lecturaCampo = null
            val g = guiaParaZona()
            val d = nueva.destino
            if (g != null && d.id != null) g.haciaDestino(d.id, d.x, d.y, d.nivel)
        }
        val s = SeguidorRuta(nueva, config.seguidor)
        seguidor = s
        // El motor pide la referencia en cada paso; se lee siempre del seguidor
        // vigente, así que un recálculo no deja una referencia vieja. El
        // desfase aprendido se conserva entre recálculos (el teléfono sigue
        // igual de girado) y se pone a cero al fijar un punto (iniciarEn).
        val g = guia?.takeIf { it.campo != null && config.campo.rumboDelPasillo }
        motor.referenciaRumbo = when {
            !config.corregirRumboConMapa -> null
            // Con campo: el eje del pasillo donde está, sea o no el de la ruta.
            g != null -> ReferenciaRumbo { p, nivel ->
                g.corredor.rumboDelPasillo(nivel, p.x, p.y, motor.rumboNavegacion, config.campo.anchoMaximoReferencia)
            }
            else -> ReferenciaRumbo { p, nivel -> seguidor?.rumboDeReferencia(p, nivel) }
        }
        ruta = nueva
        ultima = null
        val primeras = s.iniciar()
        if (silencioso) return
        if (recalculada) {
            emitir(EventoAura.RutaRecalculada(nueva, "Ruta recalculada. " + (primeras.firstOrNull()?.texto ?: "")))
        } else {
            emitir(EventoAura.RutaIniciada(nueva, primeras.firstOrNull()?.texto ?: ""))
        }
    }

    private fun alEventoMotor(evento: MotorInercial.Evento) {
        when (evento) {
            is MotorInercial.Evento.Paso -> alPaso(evento.timestamp, evento.longitud)
            is MotorInercial.Evento.CambioNivel -> {
                // El mapa manda: si la zona no tiene un piso al que se pueda
                // llegar con este desnivel, el evento es ruido y se descarta.
                // (Estación UNI tiene todos sus puntos en el nivel 0; el 7/10
                // la app llegó al "piso 30".)
                if (!nivelPosibleEnMapa(evento.deltaMetros)) return
                if (config.confirmarNivelesAutomaticamente) motor.aplicarCambioNivel(evento.deltaMetros)
                val sube = evento.deltaMetros > 0
                emitir(
                    EventoAura.CambioNivel(
                        evento.deltaMetros, motor.pdr.nivel, evento.fuente,
                        if (sube) "Subiste un piso." else "Bajaste un piso.",
                    )
                )
            }
        }
    }

    /**
     * ¿Existe en la zona el piso al que llevaría este desnivel? Sin zona
     * elegida (o sin puntos) no hay con qué comparar y se acepta.
     */
    internal fun nivelPosibleEnMapa(deltaMetros: Double, alturaDePlanta: Double = 3.0): Boolean {
        val niveles = zona?.puntos?.map { it.nivel }?.toSet().orEmpty()
        if (niveles.isEmpty()) return true
        if (niveles.size == 1) return false
        val pisos = (deltaMetros / alturaDePlanta).roundToInt().let { if (it != 0) it else if (deltaMetros > 0) 1 else -1 }
        return (motor.pdr.nivel + pisos) in niveles
    }

    private fun alPaso(timestamp: Double, longitudPaso: Double) {
        inferirNivel()
        val s = seguidor ?: return
        val act = s.actualizar(motor.pdr.posicion, motor.pdr.nivel, motor.rumboNavegacion, timestamp)
        ultima = act
        nivelPorEmparejamiento(s.ruta, act)
        val lectura = guia?.takeIf { it.campo != null }?.alPaso(motor.pdr.posicion, motor.pdr.nivel, longitudPaso)
        lecturaCampo = lectura

        if (config.corregirConMapa) {
            val referencia = act.referencia
            if (referencia != null) {
                motor.referenciaEnPlano(
                    pe.pucp.aura.algoritmo.comun.Posicion(referencia.punto.x, referencia.punto.y, referencia.punto.z),
                    referencia.dx, referencia.dy, referencia.instante,
                )
                emitir(
                    EventoAura.ReferenciaReconocida(
                        referencia.punto.nombre, motor.zancada.factor,
                        "Posición corregida en ${referencia.punto.nombre}.",
                    )
                )
            } else {
                act.correccion?.let { (dx, dy) -> motor.pdr.desplazar(dx, dy) }
            }
        }

        act.avisos.forEach { indicacion ->
            if (indicacion.tipo == pe.pucp.aura.algoritmo.ruta.TipoIndicacion.LLEGADA) {
                emitir(EventoAura.Llegada(s.ruta.destino, indicacion.texto))
            } else {
                emitir(EventoAura.Aviso(indicacion))
            }
        }

        if (lectura != null) {
            alPasoConCampo(lectura, act)
            return
        }

        if (act.nuevoDesvio) {
            desvios++
            if (desvios >= config.maxDesvios) {
                emitir(
                    EventoAura.SolicitarAsistencia(
                        "desvios_repetidos",
                        "Te has desviado varias veces. Te sugiero pedir ayuda al personal de la estación.",
                    )
                )
            } else {
                emitir(
                    EventoAura.Desvio(
                        act.errorLateralM, desvios,
                        "Te saliste de la ruta." + if (config.recalcularAutomaticamente) " Recalculando." else "",
                    )
                )
                if (config.recalcularAutomaticamente) recalcular()
            }
        }
    }

    /**
     * Con el campo, el desvío es la pérdida de progreso hacia el destino, no
     * la distancia a la línea de la ruta. Se avisa una sola vez, diciendo hacia
     * dónde girar; la ruta se recalcula en silencio para que las maniobras
     * siguientes salgan de donde está la persona.
     */
    private fun alPasoConCampo(lectura: GuiaCampo.Lectura, act: SeguidorRuta.Actualizacion) {
        val r = lectura.resultado
        val q = lectura.consulta
        // Restricción al área caminable: el PDR no atraviesa paredes. Sólo
        // mientras se avanza (en un desvío real la posición queda donde está).
        val margen = config.campo.restringirFueraDe
        if (config.corregirConMapa && margen != null && q.fueraM > margen &&
            r.confianza != Confianza.DESVIADO && q.xCaminable.isFinite()
        ) {
            val p = motor.pdr.posicion
            val f = (q.fueraM - margen) / q.fueraM
            motor.pdr.desplazar((q.xCaminable - p.x) * f, (q.yCaminable - p.y) * f)
        }
        if (r.nuevoDesvio) {
            desvios++
            if (desvios >= config.maxDesvios) {
                emitir(
                    EventoAura.SolicitarAsistencia(
                        "desvios_repetidos",
                        "Te has desviado varias veces. Te sugiero pedir ayuda al personal de la estación.",
                    )
                )
            } else {
                emitir(
                    EventoAura.Desvio(
                        maxOf(lectura.consulta.fueraM, r.perdidaM), desvios,
                        GuiaCampo.fraseReorientacion(motor.rumboSiConocido(), lectura.consulta.rumbo),
                    )
                )
            }
            if (config.recalcularAutomaticamente) recalcular(silencioso = true)
        } else if (act.nuevoDesvio && r.confianza == Confianza.EN_RUTA && config.recalcularAutomaticamente) {
            // Avanza hacia el destino por otro camino válido: la línea quedó
            // vieja, pero la persona va bien. Se rehace la ruta sin decir nada.
            recalcular(silencioso = true)
        }
    }

    private fun recalcular(silencioso: Boolean = config.recalculoSilencioso) {
        val destinoId = ruta?.destino?.id ?: return
        val z = zona ?: return
        val resultado = planificador.desdePosicion(
            centroId!!, z, motor.pdr.posicion, motor.pdr.nivel, destinoId, motor.rumboSiConocido(),
        )
        when (resultado) {
            is PlanificadorRuta.Resultado.Ok -> empezar(resultado.ruta, recalculada = true, silencioso = silencioso)
            is PlanificadorRuta.Resultado.Error -> {
                error = resultado.detalle
                emitir(EventoAura.SinRuta(resultado.motivo.name, resultado.detalle))
            }
        }
    }

    /**
     * El piso se deduce también de la altura: si la Z continua coincide con la
     * de los puntos de otro piso y ya no con la del actual, se cambia.
     *
     * Cubre el caso que el detector de nivel no ve: una escalera mecánica
     * larga y lenta cuyo desnivel se sostiene, pero que se asienta después de
     * que el detector ya se re-armó.
     */
    private fun inferirNivel() {
        if (!config.inferirNivelPorAltura || !motor.tieneBarometro) return
        val puntos = zona?.puntos ?: return
        if (puntos.isEmpty()) return
        val z = motor.pdr.posicion.z
        val porNivel = puntos.groupBy { it.nivel }.mapValues { (_, ps) -> mediana(ps.map { it.z }) }
        val actual = motor.pdr.nivel
        val zActual = porNivel[actual]
        val (candidato, zCandidato) = porNivel.minBy { abs(z - it.value) }.toPair()
        if (candidato != actual && abs(z - zCandidato) < 1.2 && (zActual == null || abs(z - zActual) > 1.8)) {
            motor.pdr.fijarNivel(candidato)
        }
    }

    /**
     * Si el usuario encaja claramente en un pasillo de otro piso de la ruta, es
     * que ya cambió de piso aunque el detector no lo haya registrado todavía.
     * Con barómetro se exige además que la altura lo confirme, para no
     * confundir pisos superpuestos.
     */
    private fun nivelPorEmparejamiento(r: RutaCalculada, act: SeguidorRuta.Actualizacion) {
        val tramo = r.tramos.getOrNull(act.tramoActual) ?: return
        if (tramo.vertical) return
        val a = r.puntos[tramo.desde]
        val b = r.puntos[tramo.hacia]
        if (a.nivel != b.nivel || a.nivel == motor.pdr.nivel) return
        if (act.errorLateralM > config.seguidor.anchoCorredor) return
        if (motor.tieneBarometro && abs(motor.pdr.posicion.z - (a.z + b.z) / 2) > 1.5) return
        val antes = motor.pdr.nivel
        motor.pdr.fijarNivel(a.nivel)
        // Sin barómetro esta es LA forma de saber que subió/bajó la escalera:
        // ya camina por el pasillo del otro piso de la ruta. Se avisa.
        val sube = a.nivel > antes
        emitir(
            EventoAura.CambioNivel(
                (a.nivel - antes) * 3.0, a.nivel, FUENTE_MAPA,
                if (sube) "Llegaste al piso de arriba." else "Llegaste al piso de abajo.",
            )
        )
    }

    private fun puntoCercano(): PuntoCercano? {
        val puntos = zona?.puntos ?: return null
        if (!motor.pdr.origenFijado) return null
        val m = PointMatcher.masCercano(motor.pdr.posicion, puntos.filter { it.nivel == motor.pdr.nivel }.ifEmpty { puntos })
            ?: return null
        if (m.distanciaXY > config.radioPuntoCercano) return null
        return PuntoCercano(m.punto.id, m.punto.nombre, m.distanciaXY, m.punto.nivel)
    }

    private fun registrar(resultado: PlanificadorRuta.Resultado): PlanificadorRuta.Resultado {
        when (resultado) {
            is PlanificadorRuta.Resultado.Ok -> {
                ruta = resultado.ruta
                error = null
            }
            is PlanificadorRuta.Resultado.Error -> error = resultado.detalle
        }
        return resultado
    }

    private fun sinZona() = registrar(
        PlanificadorRuta.Resultado.Error(
            PlanificadorRuta.MotivoSinRuta.PUNTO_INEXISTENTE,
            "Elige primero el centro y la zona (seleccionarZona).",
        )
    )

    private fun emitir(evento: EventoAura) {
        alEvento?.invoke(evento)
    }

    private fun mediana(v: List<Double>): Double {
        val o = v.sorted()
        return if (o.size % 2 == 1) o[o.size / 2] else (o[o.size / 2 - 1] + o[o.size / 2]) / 2
    }
}
