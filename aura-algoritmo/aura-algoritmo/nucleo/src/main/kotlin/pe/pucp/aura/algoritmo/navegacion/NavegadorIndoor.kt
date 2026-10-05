package pe.pucp.aura.algoritmo.navegacion

import pe.pucp.aura.algoritmo.indoor.MotorInercial
import pe.pucp.aura.algoritmo.mapa.Mapa
import pe.pucp.aura.algoritmo.mapa.PointMatcher
import pe.pucp.aura.algoritmo.mapa.Zona
import pe.pucp.aura.algoritmo.ruta.PlanificadorRuta
import pe.pucp.aura.algoritmo.ruta.PuntoRuta
import pe.pucp.aura.algoritmo.ruta.RutaCalculada
import pe.pucp.aura.algoritmo.ruta.SeguidorRuta
import kotlin.math.abs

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
        val planificador: PlanificadorRuta.Config = PlanificadorRuta.Config(),
        val seguidor: SeguidorRuta.Config = SeguidorRuta.Config(),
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
    private var desvios = 0
    private var error: String? = null
    private val planificador get() = PlanificadorRuta(config.planificador)

    init {
        motor.alEvento = ::alEventoMotor
    }

    // ---------- Mapa y zona ----------

    fun cargarMapa(nuevo: Mapa) {
        mapa = nuevo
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
        if (centroId != this.centroId || zonaId != this.zonaId) cancelarNavegacion()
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
        ruta?.let { if (seguidor != null) navegarA(it.destino.id ?: return@let) }
        return true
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
        )
    }

    // ---------- Interno ----------

    private fun empezar(nueva: RutaCalculada, recalculada: Boolean) {
        val s = SeguidorRuta(nueva, config.seguidor)
        seguidor = s
        ruta = nueva
        ultima = null
        val primeras = s.iniciar()
        if (recalculada) {
            emitir(EventoAura.RutaRecalculada(nueva, "Ruta recalculada. " + (primeras.firstOrNull()?.texto ?: "")))
        } else {
            emitir(EventoAura.RutaIniciada(nueva, primeras.firstOrNull()?.texto ?: ""))
        }
    }

    private fun alEventoMotor(evento: MotorInercial.Evento) {
        when (evento) {
            is MotorInercial.Evento.Paso -> alPaso(evento.timestamp)
            is MotorInercial.Evento.CambioNivel -> {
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

    private fun alPaso(timestamp: Double) {
        inferirNivel()
        val s = seguidor ?: return
        val act = s.actualizar(motor.pdr.posicion, motor.pdr.nivel, motor.rumboEfectivo, timestamp)
        ultima = act
        nivelPorEmparejamiento(s.ruta, act)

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

    private fun recalcular() {
        val destinoId = ruta?.destino?.id ?: return
        val z = zona ?: return
        val resultado = planificador.desdePosicion(
            centroId!!, z, motor.pdr.posicion, motor.pdr.nivel, destinoId, motor.rumboSiConocido(),
        )
        when (resultado) {
            is PlanificadorRuta.Resultado.Ok -> empezar(resultado.ruta, recalculada = true)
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
        motor.pdr.fijarNivel(a.nivel)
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
