package expo.modules.auranativo

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Looper
import android.util.Log

/**
 * GPS continuo para la navegación en bus (avisos de "próxima parada").
 *
 * Antes la app usaba `watchPositionAsync` de expo-location, que se PAUSA solo
 * cuando la app deja de estar en pantalla (expo-location detiene sus
 * suscripciones en `OnActivityEntersBackground`). Con la pantalla apagada o el
 * celular en el bolsillo dejaban de llegar posiciones y no sonaba ningún aviso.
 *
 * Este lector vive en el módulo nativo y no depende de la pantalla: mientras
 * [ServicioNavegacion] esté en primer plano, Android le sigue entregando
 * ubicación con la pantalla apagada.
 *
 * Escucha GPS y red a la vez: la red da algo al arrancar o bajo techo, pero en
 * cuanto el GPS entrega lecturas buenas, las de red (±30–1000 m) se descartan
 * para que no hagan saltar la posición del bus.
 */
internal class GpsContinuo(
  private val context: Context,
  private val alFix: (Map<String, Any?>) -> Unit,
) {
  private val lm = context.getSystemService(Context.LOCATION_SERVICE) as LocationManager
  private var ultimoGps: Location? = null
  var activo = false
    private set

  private val oyenteGps = LocationListener { l ->
    ultimoGps = l
    entregar(l)
  }

  private val oyenteRed = LocationListener { l ->
    val g = ultimoGps
    // GPS reciente y al menos igual de preciso: la red solo estorba.
    if (g != null && l.time - g.time < VENTANA_GPS_MS && g.accuracy <= l.accuracy) return@LocationListener
    entregar(l)
  }

  private fun tienePermiso() =
    context.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
      context.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED

  /** @return false si no hay permiso o ningún proveedor encendido. */
  fun iniciar(intervaloMs: Long): Boolean {
    detener()
    if (!tienePermiso()) return false
    var alguno = false
    try {
      if (runCatching { lm.isProviderEnabled(LocationManager.GPS_PROVIDER) }.getOrDefault(false)) {
        lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, intervaloMs, 0f, oyenteGps, Looper.getMainLooper())
        alguno = true
      }
      if (runCatching { lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER) }.getOrDefault(false)) {
        lm.requestLocationUpdates(
          LocationManager.NETWORK_PROVIDER, maxOf(intervaloMs, 5_000L), 0f, oyenteRed, Looper.getMainLooper(),
        )
        alguno = true
      }
    } catch (e: SecurityException) {
      Log.w(TAG, "Sin permiso de ubicación", e)
      detener()
      return false
    }
    activo = alguno
    if (alguno) entregarUltimaConocida()
    return alguno
  }

  fun detener() {
    runCatching { lm.removeUpdates(oyenteGps) }
    runCatching { lm.removeUpdates(oyenteRed) }
    activo = false
    ultimoGps = null
  }

  /** Arranque rápido: una lectura en caché reciente y razonable. */
  private fun entregarUltimaConocida() {
    val cache = listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)
      .mapNotNull { runCatching { lm.getLastKnownLocation(it) }.getOrNull() }
      .filter { System.currentTimeMillis() - it.time < 30_000 && it.hasAccuracy() && it.accuracy <= 100f }
      .minByOrNull { it.accuracy }
    cache?.let { entregar(it) }
  }

  private fun entregar(l: Location) {
    alFix(
      mapOf(
        "latitude" to l.latitude,
        "longitude" to l.longitude,
        "accuracy" to if (l.hasAccuracy()) l.accuracy.toDouble() else null,
        "speed" to if (l.hasSpeed()) l.speed.toDouble() else null,
        "heading" to if (l.hasBearing()) l.bearing.toDouble() else null,
        "altitude" to if (l.hasAltitude()) l.altitude else null,
        "timestamp" to l.time.toDouble(),
        "provider" to l.provider,
      )
    )
  }

  companion object {
    private const val TAG = "OrientaGps"
    private const val VENTANA_GPS_MS = 10_000L
  }
}
