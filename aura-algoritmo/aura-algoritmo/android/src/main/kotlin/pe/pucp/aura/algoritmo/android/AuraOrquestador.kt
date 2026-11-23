package pe.pucp.aura.algoritmo.android

import android.Manifest
import android.content.Context
import android.os.Build
import android.os.SystemClock
import android.util.Log
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import pe.pucp.aura.algoritmo.android.outdoor.MonitorExterior
import pe.pucp.aura.algoritmo.android.sensores.LocationService
import pe.pucp.aura.algoritmo.android.sensores.SensorService
import pe.pucp.aura.algoritmo.android.sensores.Voz
import pe.pucp.aura.algoritmo.indoor.MotorInercial
import pe.pucp.aura.algoritmo.mapa.Mapa
import pe.pucp.aura.algoritmo.navegacion.EstadoAura
import pe.pucp.aura.algoritmo.navegacion.EstadoNavegacion
import pe.pucp.aura.algoritmo.navegacion.EventoAura
import pe.pucp.aura.algoritmo.navegacion.JsonContrato
import pe.pucp.aura.algoritmo.navegacion.ModoAura
import pe.pucp.aura.algoritmo.navegacion.NavegadorIndoor
import pe.pucp.aura.algoritmo.navegacion.OpcionesMapa
import pe.pucp.aura.algoritmo.navegacion.RespuestaRuta
import pe.pucp.aura.algoritmo.navegacion.SolicitudRuta
import pe.pucp.aura.algoritmo.outdoor.EstimadorCoordenada
import pe.pucp.aura.algoritmo.outdoor.MonitorTrayecto
import pe.pucp.aura.algoritmo.registro.FormatoRegistro
import pe.pucp.aura.algoritmo.ruta.PlanificadorRuta

/**
 * **Orquestador de AURA: el único objeto con el que habla el frontend.**
 *
 * Reúne la geolocalización indoor (sensores → [MotorInercial] → [NavegadorIndoor])
 * y la outdoor (GNSS → [MonitorExterior]), y las expone como:
 *
 *  - [estado]: un [StateFlow] con todo lo que hay que pintar (posición, rumbo,
 *    piso, ruta, próxima indicación, distancia a la estación…), ~10 veces por
 *    segundo;
 *  - [eventos]: un [SharedFlow] con los sucesos puntuales (anunciar una
 *    indicación, llegada, desvío, alerta de próxima parada…), cada uno con su
 *    frase lista para voz;
 *  - llamadas simples para lo que decide el usuario: cargar el mapa, elegir
 *    puntos, pedir una ruta.
 *
 * Si el frontend no es Kotlin (React Native, Flutter, WebView), las variantes
 * `*Json` reciben y devuelven texto JSON con el mismo contrato
 * (ver `navegacion/ContratoFrontend.kt`).
 *
 * ```kotlin
 * val aura = AuraOrquestador(context)
 * aura.cargarMapa(json)                                  // aura_mapas.json
 * val opciones = aura.opciones()                          // para armar la lista
 * aura.iniciarSensores()
 * aura.solicitarRuta(SolicitudRuta("ct_uni", "zn_ingreso",
 *     origenId = "pt_entrada", destinoId = "pt_anden_n"))  // guía desde la entrada
 * aura.estado.collect { pintar(it) }
 * aura.eventos.collect { if (it is EventoAura.Llegada) vibrar() }
 * ```
 *
 * Hilos: todas las llamadas públicas son seguras desde el hilo principal. El
 * procesamiento de sensores corre en su propio hilo; ambos se serializan con un
 * cerrojo, así que una ruta pedida desde la UI nunca ve un PDR a medio
 * actualizar.
 */
class AuraOrquestador(
    context: Context,
    val config: Config = Config(),
) {

    data class Config(
        /** Locutar los eventos con el TextToSpeech del sistema. */
        val hablar: Boolean = true,
        /** Eventos que se locutan, si [hablar]. */
        val eventosHablados: Set<Class<out EventoAura>> = setOf(
            EventoAura.Aviso::class.java,
            EventoAura.RutaIniciada::class.java,
            EventoAura.RutaRecalculada::class.java,
            EventoAura.Llegada::class.java,
            EventoAura.Desvio::class.java,
            EventoAura.SolicitarAsistencia::class.java,
            EventoAura.SinRuta::class.java,
            EventoAura.CambioNivel::class.java,
            EventoAura.AlertaExterior::class.java,
        ),
        val motor: MotorInercial.Config = MotorInercial.Config(),
        val navegador: NavegadorIndoor.Config = NavegadorIndoor.Config(),
        /** Frecuencia pedida a los sensores inerciales. (Hz) */
        val frecuenciaSensoresHz: Int = 50,
        /** Periodo mínimo entre publicaciones de [estado]. (ms) */
        val periodoPublicacionMs: Long = 100L,
    )

    // ---------- Piezas ----------

    val sensores = SensorService(context)
    val ubicacion = LocationService(context)
    val motor = MotorInercial(config.motor).also { it.tieneBarometro = sensores.disponibilidad.barometro }
    val navegador = NavegadorIndoor(motor, config.navegador)
    val exterior = MonitorExterior(context, ubicacion)
    private val voz: Voz? = if (config.hablar) Voz(context) else null

    // ---------- Salidas hacia el frontend ----------

    private val _estado = MutableStateFlow(EstadoAura())
    val estado: StateFlow<EstadoAura> = _estado.asStateFlow()

    private val _eventos = MutableSharedFlow<EventoAura>(extraBufferCapacity = 64)
    val eventos: SharedFlow<EventoAura> = _eventos.asSharedFlow()

    // ---------- Estado interno ----------

    /** Serializa el hilo de sensores con las llamadas de la UI. */
    private val cerrojo = Any()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    @Volatile private var modo = ModoAura.INACTIVO
    @Volatile private var sensoresActivos = false
    @Volatile private var tieneMapa = false
    @Volatile private var interior = EstadoNavegacion()
    @Volatile private var ultimaPublicacion = 0L

    // ---------- Registro de campo (T7) ----------

    /**
     * Si no es null, recibe cada línea del registro de campo (NDJSON, ver
     * [FormatoRegistro]): las muestras de sensores **antes** de
     * `motor.procesarMuestra`, la altitud, los pasos de hardware, los eventos y
     * las acciones del frontend que mueven la navegación. Con eso
     * `ReproductorRegistro` (pruebas del núcleo) repite el recorrido en la PC.
     *
     * Se llama en el hilo de sensores ~50 veces por segundo y con el cerrojo
     * tomado: debe ser rápido (agregar a un búfer y escribir el archivo en otro
     * hilo). Si lanza una excepción, la línea se pierde y la navegación sigue.
     */
    @Volatile var registrador: ((String) -> Unit)? = null

    /** Ordena las líneas que llegan de hilos distintos (sensores, UI, GNSS). */
    private val cerrojoRegistro = Any()

    /** SHA-256 del último mapa cargado como texto, para la línea `meta`. */
    @Volatile private var huellaMapa: String? = null

    init {
        sensores.onMuestra = { m ->
            synchronized(cerrojo) {
                registrar { FormatoRegistro.muestra(m) }
                motor.procesarMuestra(m)
                refrescarInterior(forzar = false)
            }
        }
        sensores.onAltitud = { altitud, t ->
            synchronized(cerrojo) {
                registrar { FormatoRegistro.altitud(t, altitud) }
                motor.procesarAltitudBarometrica(altitud, t)
            }
        }
        sensores.onPasoHardware = { t ->
            synchronized(cerrojo) {
                registrar { FormatoRegistro.pasoHardware(t) }
                motor.procesarPasoHardware(t)
            }
        }
        // Los eventos del navegador llegan dentro del cerrojo (hilo de
        // sensores): emitir y locutar no bloquean, así que se hace aquí mismo.
        navegador.alEvento = ::emitir

        exterior.alAlerta = { alerta ->
            if (alerta.tipo == MonitorTrayecto.TipoAlerta.LLEGADA && modo == ModoAura.EXTERIOR) {
                // Máquina de tres estados del documento indoor:
                // en ruta → aproximándose → confirmado dentro.
                modo = ModoAura.APROXIMANDO
            }
            emitir(EventoAura.AlertaExterior(alerta.tipo, alerta.estacion, alerta.distanciaM, alerta.mensaje))
            publicar()
        }
        scope.launch { exterior.estado.collect { publicar() } }
    }

    // ---------- Mapa y opciones ----------

    /**
     * Carga el `aura_mapas.json` exportado por la app de mapeo.
     * @return false si el texto no es un mapa válido.
     */
    fun cargarMapa(json: String): Boolean = try {
        cargarMapa(Mapa.desdeJson(json))
        huellaMapa = FormatoRegistro.huella(json)
        true
    } catch (e: Exception) {
        emitir(EventoAura.SinRuta("MAPA_INVALIDO", "No se pudo leer el mapa: ${e.message}"))
        false
    }

    fun cargarMapa(mapa: Mapa) {
        synchronized(cerrojo) {
            navegador.cargarMapa(mapa)
            tieneMapa = mapa.centros.isNotEmpty()
            refrescarInterior(forzar = true)
        }
    }

    /** Centros, zonas y puntos, para que el frontend arme la selección. */
    fun opciones(): OpcionesMapa = synchronized(cerrojo) { OpcionesMapa.desde(navegador.mapa) }

    fun opcionesJson(): String = opciones().aJson()

    // ---------- Sensores ----------

    /** Qué hay que pedir en tiempo de ejecución antes de [iniciarSensores]. */
    fun permisosNecesarios(): Array<String> = buildList {
        add(Manifest.permission.ACCESS_FINE_LOCATION)
        add(Manifest.permission.ACCESS_COARSE_LOCATION)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) add(Manifest.permission.ACTIVITY_RECOGNITION)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) add(Manifest.permission.POST_NOTIFICATIONS)
    }.toTypedArray()

    fun iniciarSensores() {
        sensores.iniciar(config.frecuenciaSensoresHz)
        sensoresActivos = true
        publicar()
    }

    /** Apaga los sensores inerciales (batería). No detiene el monitoreo exterior. */
    fun detenerSensores() {
        sensores.detener()
        sensoresActivos = false
        publicar()
    }

    // ---------- Interior ----------

    fun seleccionarZona(centroId: String, zonaId: String): Boolean = synchronized(cerrojo) {
        registrar { FormatoRegistro.accion(ahora(), "seleccionarZona", "centroId" to centroId, "zonaId" to zonaId) }
        navegador.seleccionarZona(centroId, zonaId).also { refrescarInterior(true) }
    }

    /**
     * El usuario está parado sobre un punto guardado (la puerta por la que
     * entra). Arranca ahí la geolocalización indoor.
     */
    fun iniciarEn(puntoId: String): Boolean = synchronized(cerrojo) {
        registrar { FormatoRegistro.accion(ahora(), "iniciarEn", "puntoId" to puntoId) }
        val ok = navegador.iniciarEn(puntoId)
        if (ok) {
            // La referencia barométrica se reinicia junto con el PDR: el
            // desnivel se mide desde este punto.
            sensores.reiniciarReferenciaBarometrica()
            modo = ModoAura.INTERIOR
        }
        refrescarInterior(true)
        ok
    }

    /**
     * Entrada a la estación tras el monitoreo exterior: apaga el GNSS, enciende
     * los sensores y arranca el PDR en la puerta de entrada. Es el
     * `reset_origen` del documento.
     */
    fun confirmarIngreso(centroId: String, zonaId: String, puntoEntradaId: String): Boolean {
        if (!seleccionarZona(centroId, zonaId)) return false
        exterior.detener()
        if (!sensoresActivos) iniciarSensores()
        return iniciarEn(puntoEntradaId)
    }

    /** "Estoy aquí": corrige la posición sobre un punto guardado. */
    fun confirmarPosicion(puntoId: String): Boolean = synchronized(cerrojo) {
        registrar { FormatoRegistro.accion(ahora(), "confirmarPosicion", "puntoId" to puntoId) }
        val yaUbicado = motor.pdr.origenFijado
        val ok = navegador.confirmarPosicion(puntoId)
        // Si todavía no había posición, esto ARRANCA el seguimiento: el desnivel
        // se mide desde aquí.
        if (ok && !yaUbicado) {
            sensores.reiniciarReferenciaBarometrica()
            modo = ModoAura.INTERIOR
        }
        refrescarInterior(true)
        ok
    }

    /**
     * Un letrero del punto [puntoId] se leyó desde unos [distanciaM] metros.
     * Corrige solo el avance y no calibra la zancada (ver
     * [NavegadorIndoor.confirmarPosicionPorLetrero]). No habla ni recalcula.
     *
     * A diferencia de [confirmarPosicion] («Estoy aquí»), no pone a la persona
     * sobre el punto: la ubica [distanciaM] metros antes, sobre el camino por
     * el que viene.
     *
     * @return true si se aplicó.
     */
    fun confirmarPosicionPorLetrero(puntoId: String, distanciaM: Double = 3.0): Boolean = synchronized(cerrojo) {
        registrar {
            FormatoRegistro.accion(ahora(), "confirmarPosicionPorLetrero", "puntoId" to puntoId, "distanciaM" to distanciaM)
        }
        val yaUbicado = motor.pdr.origenFijado
        val ok = navegador.confirmarPosicionPorLetrero(puntoId, distanciaM) != null
        // Igual que en confirmarPosicion: si todavía no había posición, esto
        // ARRANCA el seguimiento y el desnivel se mide desde aquí.
        if (ok && !yaUbicado) {
            sensores.reiniciarReferenciaBarometrica()
            modo = ModoAura.INTERIOR
        }
        refrescarInterior(true)
        ok
    }

    /**
     * Punto de entrada de la selección hecha en el frontend.
     *
     * - `origenId` nulo: ruta desde donde está el usuario.
     * - `navegar = true`: además empieza a guiar (indicaciones por [eventos]).
     */
    fun solicitarRuta(solicitud: SolicitudRuta): PlanificadorRuta.Resultado = synchronized(cerrojo) {
        registrar { FormatoRegistro.accionSolicitarRuta(ahora(), solicitud) }
        val resultado = navegador.resolver(solicitud)
        if (resultado is PlanificadorRuta.Resultado.Ok && solicitud.navegar) {
            modo = ModoAura.INTERIOR
            // "Guíame desde X" fija la posición en X: el desnivel se mide desde ahí.
            if (solicitud.origenId != null) sensores.reiniciarReferenciaBarometrica()
        }
        if (resultado is PlanificadorRuta.Resultado.Error) {
            emitir(EventoAura.SinRuta(resultado.motivo.name, resultado.detalle))
        }
        refrescarInterior(true)
        resultado
    }

    /** Variante JSON: recibe una `SolicitudRuta` y devuelve una `RespuestaRuta`. */
    fun solicitarRutaJson(json: String): String {
        val solicitud = try {
            JsonContrato.decodeFromString(SolicitudRuta.serializer(), json)
        } catch (e: Exception) {
            return RespuestaRuta(
                ok = false,
                motivo = PlanificadorRuta.MotivoSinRuta.PUNTO_INEXISTENTE,
                detalle = "Solicitud mal formada: ${e.message}",
            ).aJson()
        }
        return RespuestaRuta.desde(solicitarRuta(solicitud)).aJson()
    }

    fun cancelarNavegacion() = synchronized(cerrojo) {
        registrar { FormatoRegistro.accion(ahora(), "cancelarNavegacion") }
        navegador.cancelarNavegacion()
        refrescarInterior(true)
    }

    /** Vuelve a decir en voz alta la próxima indicación, a pedido del usuario. */
    fun repetirIndicacion() {
        val e = _estado.value
        val frase = when (e.modo) {
            ModoAura.EXTERIOR, ModoAura.APROXIMANDO -> exterior.fraseEstado()
            else -> e.interior.siguienteIndicacion?.let { ind ->
                val d = e.interior.distanciaASiguienteM
                if (d != null && d > 1.5) "En ${d.toInt()} metros: ${ind.texto}" else ind.texto
            }
        } ?: return
        voz?.hablar(frase)
    }

    // ---------- Exterior ----------

    /** Empieza a vigilar el trayecto hacia la estación [centroId]. */
    fun iniciarTrayectoExterior(centroId: String): Boolean {
        val centro = navegador.mapa.centros.firstOrNull { it.id == centroId } ?: return false
        val lat = centro.geolocalizacionOutdoor.lat ?: return false
        val lng = centro.geolocalizacionOutdoor.lng ?: return false
        exterior.iniciar(centroId, centro.nombre, lat, lng)
        modo = ModoAura.EXTERIOR
        publicar()
        return true
    }

    fun detenerTrayectoExterior() {
        exterior.detener()
        if (modo != ModoAura.INTERIOR) modo = ModoAura.INACTIVO
        publicar()
    }

    /**
     * Mide la coordenada de un establecimiento promediando lecturas GNSS (para
     * registrar o corregir una estación).
     */
    suspend fun medirCoordenada(
        duracionMaximaMs: Long = 45_000,
        onProgreso: (LocationService.Progreso) -> Unit = {},
    ): EstimadorCoordenada.Estimacion? = ubicacion.capturarEstablecimiento(duracionMaximaMs, EstimadorCoordenada(), onProgreso)

    // ---------- Estado ----------

    fun estadoJson(): String = _estado.value.aJson()

    /** Factor de zancada aprendido, para guardarlo por usuario entre sesiones. */
    fun factorZancada(): Double = synchronized(cerrojo) { motor.zancada.factor }

    fun restaurarFactorZancada(factor: Double) = synchronized(cerrojo) {
        registrar { FormatoRegistro.accion(ahora(), "restaurarFactorZancada", "factor" to factor) }
        motor.zancada.restaurar(factor)
    }

    /**
     * «Marcar puerta» (T7): la persona que registra indica el punto real donde
     * está. Queda en el registro con la misma hora que las muestras; no toca la
     * navegación.
     */
    fun registrarMarca(puntoId: String, nota: String = "") = registrar { FormatoRegistro.marca(ahora(), puntoId, nota) }

    /** Lo que hizo ColaVoz con una frase: `dicha`, `caducada`, `cortada` o `repetida`. */
    fun registrarVoz(prioridad: Int, texto: String, resultado: String) =
        registrar { FormatoRegistro.voz(ahora(), prioridad, texto, resultado) }

    /** Cabecera del registro. El campo `mapa` es la huella del último mapa cargado con [cargarMapa]. */
    fun registrarMeta(celular: String, zona: String?, destino: String?, perfil: String?, modoLlevar: String?) =
        registrar { FormatoRegistro.meta(celular, huellaMapa ?: "", zona, destino, perfil, modoLlevar) }

    fun liberar() {
        sensores.detener()
        exterior.liberar()
        voz?.liberar()
        scope.cancel()
    }

    // ---------- Interno ----------

    /** Llamar con el cerrojo tomado. */
    private fun refrescarInterior(forzar: Boolean) {
        val ahora = System.currentTimeMillis()
        if (!forzar && ahora - ultimaPublicacion < config.periodoPublicacionMs) return
        ultimaPublicacion = ahora
        interior = navegador.estado()
        publicar()
    }

    private fun publicar() {
        _estado.value = EstadoAura(
            modo = modo,
            sensoresActivos = sensoresActivos,
            tieneMapa = tieneMapa,
            interior = interior,
            exterior = exterior.estado.value,
        )
    }

    /** Reloj monótono de los sensores (`SensorEvent.timestamp` usa la misma base). (s) */
    private fun ahora(): Double = SystemClock.elapsedRealtimeNanos() / 1_000_000_000.0

    /** Arma la línea solo si hay registrador; un error al registrar no corta la navegación. */
    private inline fun registrar(linea: () -> String) {
        val r = registrador ?: return
        try {
            val texto = linea()
            synchronized(cerrojoRegistro) { r(texto) }
        } catch (e: Exception) {
            Log.w("AuraOrquestador", "No se pudo registrar una línea: ${e.message}")
        }
    }

    private fun emitir(evento: EventoAura) {
        registrar { FormatoRegistro.evento(ahora(), evento) }
        _eventos.tryEmit(evento)
        if (voz != null && evento.texto.isNotBlank() && config.eventosHablados.any { it.isInstance(evento) } &&
            !esPisoSinBarometro(evento)
        ) {
            voz.hablar(evento.texto)
        }
    }

    /**
     * Cambio de piso estimado solo con el acelerómetro: no se locuta. En la
     * prueba de campo del 7/10/2026 dijo "Subiste un piso" ~40 veces dentro del
     * bus (llegó al "piso 30"), cortando los avisos de parada. El evento se
     * sigue emitiendo para el registro.
     */
    private fun esPisoSinBarometro(evento: EventoAura): Boolean =
        evento is EventoAura.CambioNivel && !evento.fuente.startsWith("barómetro") &&
            evento.fuente != pe.pucp.aura.algoritmo.navegacion.FUENTE_MAPA
}
