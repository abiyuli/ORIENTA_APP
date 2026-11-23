package expo.modules.auranativo

import android.content.Context
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.sample
import kotlinx.coroutines.launch
import pe.pucp.aura.algoritmo.android.AuraOrquestador
import pe.pucp.aura.algoritmo.navegacion.NavegadorIndoor
import java.io.File

/**
 * Puente entre React Native y [AuraOrquestador].
 *
 * Todo viaja como texto JSON con el contrato de
 * `aura-algoritmo/nucleo/.../navegacion/ContratoFrontend.kt`; el lado JS
 * (src/services/aura/AuraService.js) lo convierte a objetos.
 *
 * Eventos hacia JS:
 *  - `onEstado`  { json }  EstadoAura, como mucho cada `intervaloEstadoMs`.
 *  - `onEvento`  { json }  EventoAura (aviso, llegada, desvío, alerta exterior…).
 *  - `onUbicacion` { latitude, longitude, accuracy, speed, heading, altitude,
 *                    timestamp, provider }  GPS continuo del viaje en bus
 *                    (ver [GpsContinuo]); sigue llegando con la pantalla
 *                    apagada mientras [ServicioNavegacion] esté activo.
 *
 * Todas las funciones corren en el hilo principal: el orquestador usa
 * LocationManager y TextToSpeech, que necesitan un Looper, y sus llamadas son
 * cortas (el procesamiento de sensores va en su propio hilo).
 */
class AuraNativoModule : Module() {

  private var aura: AuraOrquestador? = null
  private var scope: CoroutineScope? = null
  private val trabajos = mutableListOf<Job>()
  private var gps: GpsContinuo? = null
  /** Registro de campo (solo lo usa la app de calibración). */
  private var escritorRegistro: EscritorRegistro? = null

  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  private fun aura(): AuraOrquestador =
    aura ?: throw NoInicializadoException()

  @OptIn(FlowPreview::class)
  override fun definition() = ModuleDefinition {
    Name("AuraNativo")

    Events("onEstado", "onEvento", "onUbicacion")

    Function("estaInicializado") { aura != null }

    /**
     * Crea el orquestador. Idempotente.
     * @param hablar true = el propio algoritmo locuta los eventos con el TTS
     *   de Android (es-PE). Si es false, JS decide qué decir.
     * @param intervaloEstadoMs periodo mínimo entre eventos `onEstado`.
     */
    AsyncFunction("inicializar") { hablar: Boolean, intervaloEstadoMs: Int ->
      if (aura == null) {
        val a = AuraOrquestador(
          context.applicationContext,
          AuraOrquestador.Config(
            hablar = hablar,
            // recalculoSilencioso = false A PROPÓSITO (22/11/2026): en mapas sin `ancho`
            // (Central) el aviso de desvío no dice hacia dónde ir, y la indicación
            // nueva llega con «ruta_recalculada». Con `ancho` (UNI, guía por campo) el
            // núcleo ya recalcula en silencio porque el desvío dice hacia dónde girar.
            navegador = NavegadorIndoor.Config(recalculoSilencioso = false),
          ),
        )
        val s = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
        trabajos += s.launch {
          a.estado
            .sample(intervaloEstadoMs.coerceAtLeast(50).toLong())
            .collect { sendEvent("onEstado", mapOf("json" to it.aJson())) }
        }
        trabajos += s.launch {
          a.eventos.collect { sendEvent("onEvento", mapOf("json" to it.aJson())) }
        }
        aura = a
        scope = s
      }
      true
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("liberar") {
      liberarTodo()
    }.runOnQueue(Queues.MAIN)

    // ---------- Mapa ----------

    AsyncFunction("cargarMapa") { json: String ->
      aura().cargarMapa(json)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("opciones") {
      aura().opcionesJson()
    }.runOnQueue(Queues.MAIN)

    // ---------- Sensores ----------

    Function("permisosNecesarios") {
      // No depende del orquestador: se puede pedir antes de inicializar.
      buildList {
        add(android.Manifest.permission.ACCESS_FINE_LOCATION)
        add(android.Manifest.permission.ACCESS_COARSE_LOCATION)
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.Q) {
          add(android.Manifest.permission.ACTIVITY_RECOGNITION)
        }
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.TIRAMISU) {
          add(android.Manifest.permission.POST_NOTIFICATIONS)
        }
      }
    }

    AsyncFunction("iniciarSensores") { aura().iniciarSensores() }.runOnQueue(Queues.MAIN)
    AsyncFunction("detenerSensores") { aura().detenerSensores() }.runOnQueue(Queues.MAIN)

    // ---------- Interior ----------

    AsyncFunction("seleccionarZona") { centroId: String, zonaId: String ->
      aura().seleccionarZona(centroId, zonaId)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("iniciarEn") { puntoId: String ->
      aura().iniciarEn(puntoId)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("confirmarPosicion") { puntoId: String ->
      aura().confirmarPosicion(puntoId)
    }.runOnQueue(Queues.MAIN)

    /**
     * El letrero leído por la cámara está a unos [distanciaM] metros delante:
     * corrige la posición solo a lo largo del pasillo y no toca el factor de
     * zancada (a diferencia de [confirmarPosicion], que es «Estoy aquí»).
     */
    AsyncFunction("confirmarPosicionPorLetrero") { puntoId: String, distanciaM: Double ->
      aura().confirmarPosicionPorLetrero(puntoId, distanciaM)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("confirmarIngreso") { centroId: String, zonaId: String, puntoEntradaId: String ->
      aura().confirmarIngreso(centroId, zonaId, puntoEntradaId)
    }.runOnQueue(Queues.MAIN)

    /** Recibe una SolicitudRuta en JSON y devuelve una RespuestaRuta en JSON. */
    AsyncFunction("solicitarRuta") { solicitudJson: String ->
      aura().solicitarRutaJson(solicitudJson)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("cancelarNavegacion") { aura().cancelarNavegacion() }.runOnQueue(Queues.MAIN)
    AsyncFunction("repetirIndicacion") { aura().repetirIndicacion() }.runOnQueue(Queues.MAIN)

    // ---------- Exterior ----------

    AsyncFunction("iniciarTrayectoExterior") { centroId: String ->
      aura().iniciarTrayectoExterior(centroId)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("detenerTrayectoExterior") { aura().detenerTrayectoExterior() }.runOnQueue(Queues.MAIN)

    // ---------- Estado y calibración ----------

    AsyncFunction("estado") { aura().estadoJson() }.runOnQueue(Queues.MAIN)

    AsyncFunction("factorZancada") { aura().factorZancada() }.runOnQueue(Queues.MAIN)

    AsyncFunction("restaurarFactorZancada") { factor: Double ->
      aura().restaurarFactorZancada(factor)
    }.runOnQueue(Queues.MAIN)

    // ---------- Registro de campo (app de calibración) ----------
    // Sensores crudos + acciones + marcas de puerta, en
    // <filesDir>/registros_sensores/<nombre>.ndjson, para reproducir el recorrido en la PC
    // (ReproductorRegistroTest). El escritor encola: el hilo de sensores no espera al disco.

    AsyncFunction("iniciarRegistro") { nombre: String ->
      val a = aura()
      escritorRegistro?.let { a.registrador = null; it.cerrar() }
      val seguro = nombre.replace(Regex("[^A-Za-z0-9_.-]"), "_").ifBlank { "registro" }
      val archivo = File(File(context.filesDir, CARPETA_REGISTROS), if (seguro.endsWith(".ndjson")) seguro else "$seguro.ndjson")
      val escritor = EscritorRegistro(archivo).iniciar()
      escritorRegistro = escritor
      a.registrador = escritor::agregar
      archivo.absolutePath
    }.runOnQueue(Queues.MAIN)

    /** Devuelve { ruta, lineas, descartadas, error } o null si no había registro. */
    AsyncFunction("detenerRegistro") {
      cerrarRegistro()?.let { escritor ->
        mapOf(
          "ruta" to escritor.archivo.absolutePath,
          "lineas" to escritor.escritas.toDouble(),
          "descartadas" to escritor.descartadas,
          "error" to escritor.error?.message,
        )
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("marcarPuerta") { puntoId: String, nota: String ->
      aura().registrarMarca(puntoId, nota)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("registrarVoz") { prioridad: Int, texto: String, resultado: String ->
      aura?.registrarVoz(prioridad, texto, resultado)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("registrarMeta") { celular: String, zona: String?, destino: String?, perfil: String?, modoLlevar: String? ->
      aura().registrarMeta(celular, zona, destino, perfil, modoLlevar)
    }.runOnQueue(Queues.MAIN)

    /** Contenido de un registro (para exportarlo desde JS). */
    AsyncFunction("leerRegistro") { ruta: String ->
      val base = File(context.filesDir, CARPETA_REGISTROS).canonicalFile
      val f = File(ruta).canonicalFile
      if (f.parentFile != base || !f.exists()) null else f.readText(Charsets.UTF_8)
    }

    // ---------- GPS del viaje y segundo plano ----------
    // No dependen del orquestador: funcionan aunque AURA no esté inicializado.

    /** Empieza a emitir `onUbicacion`. @return false sin permiso o sin GPS/red. */
    AsyncFunction("iniciarUbicacionContinua") { intervaloMs: Int ->
      val g = gps ?: GpsContinuo(context.applicationContext) { sendEvent("onUbicacion", it) }.also { gps = it }
      g.iniciar(intervaloMs.coerceAtLeast(500).toLong())
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("detenerUbicacionContinua") {
      gps?.detener()
    }.runOnQueue(Queues.MAIN)

    /**
     * Notificación fija "viaje en curso": mantiene el GPS con la pantalla
     * apagada. Llamar con la app en pantalla (al empezar el viaje).
     */
    AsyncFunction("mantenerEnSegundoPlano") { texto: String ->
      ServicioNavegacion.iniciar(context.applicationContext, texto)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("liberarSegundoPlano") {
      ServicioNavegacion.detener(context.applicationContext)
    }.runOnQueue(Queues.MAIN)

    OnDestroy {
      liberarTodo()
      gps?.detener()
      gps = null
      appContext.reactContext?.applicationContext?.let { ServicioNavegacion.detener(it) }
    }
  }

  private fun cerrarRegistro(): EscritorRegistro? {
    val escritor = escritorRegistro ?: return null
    aura?.registrador = null
    escritorRegistro = null
    escritor.cerrar()
    return escritor
  }

  private fun liberarTodo() {
    cerrarRegistro()
    trabajos.forEach { it.cancel() }
    trabajos.clear()
    scope?.cancel()
    scope = null
    aura?.liberar()
    aura = null
  }
}

/** Carpeta de los registros de sensores (aparte de los .jsonl de RegistroCampo, que usan "registros"). */
internal const val CARPETA_REGISTROS = "registros_sensores"

internal class NoInicializadoException :
  CodedException("ERR_AURA_NO_INICIALIZADO", "Llama a AuraService.inicializar() antes de usar AURA.", null)
