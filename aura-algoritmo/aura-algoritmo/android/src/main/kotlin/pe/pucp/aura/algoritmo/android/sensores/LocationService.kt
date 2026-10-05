package pe.pucp.aura.algoritmo.android.sensores

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Looper
import android.util.Log
import androidx.core.content.ContextCompat
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.withTimeoutOrNull
import pe.pucp.aura.algoritmo.outdoor.EstimadorCoordenada

/**
 * GPS para la parte outdoor: fija las coordenadas reales de cada centro y la
 * referencia del origen de cada zona, y alimenta el monitoreo de trayecto.
 *
 * Usa `LocationManager` de la plataforma en vez de Google Play Services para no
 * arrastrar esa dependencia. Dentro de la estación la señal se pierde — eso es
 * justamente lo que justifica el módulo indoor — así que se acepta que devuelva
 * nada.
 *
 * Tres cosas que la versión anterior hacía mal y que en la calle se notaban:
 *
 *  - **escuchaba un solo proveedor.** Elegía GPS si estaba encendido y si no,
 *    red. Nunca los comparaba, así que con GPS aún sin fijar satélites se
 *    quedaba esperando mientras la red ya tenía una posición razonable;
 *  - **aceptaba cualquier precisión.** Devolvía el primer `onLocationChanged`
 *    que llegara, que en un arranque en frío es el peor fix de toda la sesión,
 *    o una `getLastKnownLocation` de hasta 30 s sin mirar su precisión — que
 *    podía ser una celda de red con ±2 km;
 *  - **no promediaba.** Un fix suelto no es la coordenada de un
 *    establecimiento (ver [EstimadorCoordenada]).
 */
class LocationService(private val context: Context) {

    data class Fix(
        val latitud: Double,
        val longitud: Double,
        /** Precisión horizontal en metros. */
        val precision: Double,
        /** Proveedor que la entregó, para poder mostrarlo. */
        val proveedor: String = LocationManager.GPS_PROVIDER,
        /** Altitud sobre el elipsoide, si el receptor la da. (m) */
        val altitud: Double? = null,
        /** Velocidad sobre el suelo, si el receptor la da. (m/s) */
        val velocidad: Double? = null,
        val tiempoMs: Long = System.currentTimeMillis(),
    ) {
        val velocidadKmh: Double? get() = velocidad?.times(3.6)
    }

    /** Progreso de una captura promediada, para mostrarlo en vivo. */
    data class Progreso(
        val lecturas: Int,
        val descartadas: Int,
        val estimacion: EstimadorCoordenada.Estimacion?,
        val ultimoFix: Fix?,
        val suficiente: Boolean,
    )

    private val locationManager =
        context.getSystemService(Context.LOCATION_SERVICE) as LocationManager

    fun tienePermiso(): Boolean =
        ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) ==
            PackageManager.PERMISSION_GRANTED ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) ==
            PackageManager.PERMISSION_GRANTED

    /** ¿Hay algún proveedor de ubicación encendido? */
    fun hayProveedor(): Boolean = proveedoresActivos().isNotEmpty()

    private fun proveedoresActivos(): List<String> = buildList {
        // Se escuchan todos a la vez y se compara por precisión, en vez de
        // apostar por uno. El GPS acaba ganando al aire libre, pero tarda en
        // fijar satélites y mientras tanto la red ya da algo utilizable.
        runCatching {
            if (locationManager.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                add(LocationManager.GPS_PROVIDER)
            }
            if (locationManager.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                add(LocationManager.NETWORK_PROVIDER)
            }
        }
    }

    /**
     * Flujo continuo de posiciones. Es lo que consume el monitoreo de trayecto.
     *
     * @param intervaloMs periodo mínimo entre entregas que se pide al sistema.
     *   El monitor lo ajusta según la distancia a la meta (PDF §3.2.2).
     */
    fun flujoPosiciones(intervaloMs: Long = 1_000L): Flow<Fix> = callbackFlow {
        if (!tienePermiso()) {
            close()
            return@callbackFlow
        }
        val proveedores = proveedoresActivos()
        if (proveedores.isEmpty()) {
            close()
            return@callbackFlow
        }

        val listener = LocationListener { location -> trySend(location.aFix()) }

        try {
            proveedores.forEach { proveedor ->
                locationManager.requestLocationUpdates(
                    proveedor, intervaloMs, 0f, listener, Looper.getMainLooper(),
                )
            }
        } catch (e: SecurityException) {
            Log.w(TAG, "Sin permiso para escuchar ubicación", e)
            close()
            return@callbackFlow
        }

        awaitClose { runCatching { locationManager.removeUpdates(listener) } }
    }

    /**
     * Pide una única posición. Devuelve null si falta permiso, si no hay
     * proveedor encendido o si no llega señal dentro del tiempo límite.
     *
     * Se queda con la mejor lectura que llegue dentro del plazo en vez de con
     * la primera, y sólo acepta una lectura en caché si además de reciente es
     * precisa.
     */
    suspend fun obtenerPosicion(
        timeoutMs: Long = 15_000,
        precisionAceptable: Double = 20.0,
    ): Fix? {
        if (!tienePermiso()) return null
        val proveedores = proveedoresActivos()
        if (proveedores.isEmpty()) return null

        // Una lectura en caché sirve sólo si es reciente Y precisa. Antes
        // bastaba con que fuera reciente, y una posición de celda de ±2 km
        // pasaba por buena.
        val cache = proveedores
            .mapNotNull { runCatching { locationManager.getLastKnownLocation(it) }.getOrNull() }
            .filter { it.time > 0 && System.currentTimeMillis() - it.time < 30_000 }
            .map { it.aFix() }
            .minByOrNull { it.precision }
        if (cache != null && cache.precision <= precisionAceptable) return cache

        // `mejor` vive fuera del withTimeoutOrNull a propósito: al vencer el
        // plazo hay que devolver la mejor lectura recibida, no descartarla.
        var mejor: Fix? = cache
        withTimeoutOrNull(timeoutMs) {
            try {
                flujoPosiciones(0L).collect { fix ->
                    val actual = mejor
                    if (actual == null || fix.precision < actual.precision) mejor = fix
                    if (fix.precision <= precisionAceptable) throw Suficiente()
                }
            } catch (_: Suficiente) {
                // Ya es bastante buena; no hace falta esperar más.
            }
        }
        return mejor ?: ultimaConocida()
    }

    /**
     * Captura promediada de la coordenada de un establecimiento.
     *
     * Acumula lecturas durante [duracionMaximaMs] y las pasa por
     * [EstimadorCoordenada]: descarta las imprecisas, promedia ponderando por
     * 1/σ², quita los saltos por multitrayecto y reporta una precisión honesta.
     * Termina antes si alcanza la precisión objetivo.
     *
     * @param onProgreso se invoca en cada lectura, para pintar la pantalla.
     */
    suspend fun capturarEstablecimiento(
        duracionMaximaMs: Long = 45_000,
        estimador: EstimadorCoordenada = EstimadorCoordenada(),
        onProgreso: (Progreso) -> Unit = {},
    ): EstimadorCoordenada.Estimacion? {
        if (!tienePermiso() || proveedoresActivos().isEmpty()) return null

        withTimeoutOrNull(duracionMaximaMs) {
            try {
                flujoPosiciones(1_000L).collect { fix ->
                    val aceptada = estimador.agregar(
                        fix.latitud, fix.longitud, fix.precision, fix.tiempoMs,
                    )
                    val suficiente = estimador.suficiente()
                    onProgreso(
                        Progreso(
                            lecturas = estimador.total,
                            descartadas = estimador.rechazadas,
                            estimacion = estimador.estimar(),
                            ultimoFix = if (aceptada) fix else null,
                            suficiente = suficiente,
                        )
                    )
                    if (suficiente) throw Suficiente()
                }
            } catch (_: Suficiente) {
                // Alcanzada la precisión objetivo antes del plazo.
            }
        }
        return estimador.estimar()
    }

    /**
     * Señal interna para cortar la recolección sin cancelar el ámbito del
     * llamante. No lleva traza: no es un error, es un final anticipado.
     */
    private class Suficiente : RuntimeException(null, null, false, false)

    /**
     * Último recurso al vencer el plazo. Se exige que no sea antigua: una
     * posición de hace una hora describe dónde estuvo el teléfono, no dónde
     * está, y guardarla como coordenada de un establecimiento sería peor que
     * no guardar nada.
     */
    private fun ultimaConocida(edadMaximaMs: Long = 300_000): Fix? = runCatching {
        val ahora = System.currentTimeMillis()
        proveedoresActivos()
            .mapNotNull { locationManager.getLastKnownLocation(it) }
            .filter { it.time > 0 && ahora - it.time <= edadMaximaMs }
            .map { it.aFix() }
            .minByOrNull { it.precision }
    }.getOrNull()

    private fun Location.aFix() = Fix(
        latitud = latitude,
        longitud = longitude,
        // Un receptor que no declara precisión no es confiable: se le asigna
        // una mala para que los filtros de más arriba lo traten como tal.
        precision = if (hasAccuracy()) accuracy.toDouble() else 9_999.0,
        proveedor = provider ?: "?",
        altitud = if (hasAltitude()) altitude else null,
        velocidad = if (hasSpeed()) speed.toDouble() else null,
        tiempoMs = if (time > 0) time else System.currentTimeMillis(),
    )

    private companion object {
        const val TAG = "AuraLocationService"
    }
}
