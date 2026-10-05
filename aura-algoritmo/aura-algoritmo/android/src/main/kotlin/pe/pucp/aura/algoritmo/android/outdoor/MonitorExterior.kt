package pe.pucp.aura.algoritmo.android.outdoor

import android.content.Context
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import pe.pucp.aura.algoritmo.android.sensores.LocationService
import pe.pucp.aura.algoritmo.android.sensores.ServicioTrayecto
import pe.pucp.aura.algoritmo.navegacion.EstadoExterior
import pe.pucp.aura.algoritmo.outdoor.MonitorTrayecto

/**
 * Módulo outdoor de monitoreo de trayecto, cableado contra el GPS del teléfono.
 *
 * La lógica pura — geofences de 300 m y 50 m, histéresis, filtrado por
 * precisión — vive en [MonitorTrayecto] y se prueba en la JVM. Aquí se resuelve
 * lo que necesita Android: suscribirse al proveedor de ubicación, reajustar el
 * periodo de muestreo según la distancia a la meta (documento outdoor §3.2.2) y
 * sostener el muestreo con la pantalla apagada ([ServicioTrayecto]).
 *
 * Las alertas no se locutan aquí: salen por [alAlerta] y quien lo use decide
 * (el [pe.pucp.aura.algoritmo.android.AuraOrquestador] las pasa a voz y al
 * frontend).
 */
class MonitorExterior(
    context: Context,
    private val location: LocationService,
) {

    private val appContext = context.applicationContext
    private val monitor = MonitorTrayecto()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    private val _estado = MutableStateFlow(EstadoExterior())
    val estado: StateFlow<EstadoExterior> = _estado.asStateFlow()

    /** Se invoca en el hilo principal con cada alerta nueva (pre-arribo, llegada). */
    var alAlerta: ((MonitorTrayecto.Alerta) -> Unit)? = null

    private var trabajo: Job? = null

    @Volatile
    private var ultimaLecturaMs: Long = 0L

    /** Fijación de ruta (documento outdoor §2, etapa 1). */
    fun iniciar(centroId: String?, nombreDestino: String, lat: Double, lng: Double) {
        detener()
        monitor.fijarDestino(nombreDestino, lat, lng)
        _estado.value = EstadoExterior(
            activo = true,
            fase = MonitorTrayecto.Estado.EN_TRANSITO,
            destinoCentroId = centroId,
            destino = nombreDestino,
        )
        ultimaLecturaMs = System.currentTimeMillis()
        ServicioTrayecto.iniciar(appContext, "Hacia $nombreDestino")
        trabajo = scope.launch {
            // El vigía tiene que morir con el bucle: si no, tras la llegada
            // seguiría marcando "sin señal" sobre un viaje ya terminado.
            val vigia = launch { vigilarSenal() }
            try {
                bucle()
            } finally {
                vigia.cancel()
            }
        }
    }

    /** Cierre de trayecto (documento outdoor §2, etapa 5). */
    fun detener() {
        trabajo?.cancel()
        trabajo = null
        monitor.limpiar()
        ServicioTrayecto.detener(appContext)
        _estado.value = EstadoExterior()
    }

    fun liberar() = detener()

    /** Frase con el estado actual, para "repetir en voz alta". */
    fun fraseEstado(): String? {
        val e = _estado.value
        val destino = e.destino ?: return null
        val d = e.distanciaM ?: return "Buscando señal hacia $destino."
        return "A $destino le faltan ${d.toInt()} metros."
    }

    /**
     * Bucle de monitoreo. El periodo de muestreo se ajusta al tramo: 10 s lejos,
     * 3 s intermedio, 1 s en la fase de llegada.
     */
    private suspend fun bucle() {
        while (currentCoroutineContext().isActive) {
            val objetivo = monitor.intervaloMs
            try {
                location.flujoPosiciones(objetivo).collect { fix ->
                    procesar(fix)
                    if (monitor.estado == MonitorTrayecto.Estado.LLEGADA) throw Terminar()
                    if (monitor.intervaloMs != objetivo) throw ReSuscribir()
                }
                // El flujo se cerró solo: sin permiso o sin proveedor encendido.
                _estado.value = _estado.value.copy(sinSenal = true)
                delay(5_000L)
            } catch (_: ReSuscribir) {
                // Vuelta al while, ya con el periodo nuevo.
            } catch (_: Terminar) {
                ServicioTrayecto.detener(appContext)
                _estado.value = _estado.value.copy(activo = false)
                return
            }
        }
    }

    /** Bajo tierra el GNSS calla; avisarlo es mejor que la falsa certeza. */
    private suspend fun vigilarSenal() {
        while (currentCoroutineContext().isActive) {
            delay(5_000L)
            val callado = System.currentTimeMillis() - ultimaLecturaMs > 30_000L
            if (callado != _estado.value.sinSenal) {
                _estado.value = _estado.value.copy(sinSenal = callado)
            }
        }
    }

    private fun procesar(fix: LocationService.Fix) {
        ultimaLecturaMs = System.currentTimeMillis()
        val alerta = monitor.actualizar(fix.latitud, fix.longitud, fix.precision)
        alerta?.let {
            // También en la notificación: la voz no sirve si los auriculares se
            // desemparejaron a mitad de viaje.
            ServicioTrayecto.iniciar(appContext, it.mensaje)
            alAlerta?.invoke(it)
        }

        val anterior = _estado.value
        _estado.value = anterior.copy(
            activo = true,
            fase = monitor.estado,
            destino = monitor.destino?.nombre,
            distanciaM = monitor.distanciaM.takeIf { it.isFinite() },
            rumboM = monitor.rumboM.takeIf { it.isFinite() },
            precisionM = monitor.precisionM.takeIf { it.isFinite() },
            velocidadKmh = fix.velocidadKmh,
            intervaloMs = monitor.intervaloMs,
            lecturas = anterior.lecturas + 1,
            lecturasIgnoradas = monitor.lecturasIgnoradas,
            ultimaAlerta = alerta?.mensaje ?: anterior.ultimaAlerta,
            sinSenal = false,
        )
    }

    private class ReSuscribir : RuntimeException(null, null, false, false)
    private class Terminar : RuntimeException(null, null, false, false)
}
