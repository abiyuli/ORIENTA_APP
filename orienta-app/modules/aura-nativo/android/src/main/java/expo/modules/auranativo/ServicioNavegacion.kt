package expo.modules.auranativo

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.util.Log

/**
 * Servicio en primer plano de ORIENTA mientras hay un viaje activo.
 *
 * No tiene lógica: lo que aporta es que Android siga entregando ubicación a la
 * app con la pantalla apagada (sin él, desde Android 8 son unas pocas lecturas
 * por hora). Muestra una notificación fija "ORIENTA — viaje en curso".
 *
 * Es distinto del `ServicioTrayecto` de aura-algoritmo a propósito: ese lo
 * prende y apaga el monitoreo exterior por su cuenta, y si fueran el mismo,
 * al terminar el monitoreo se cortaría también el GPS del bus.
 */
class ServicioNavegacion : Service() {

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val texto = intent?.getStringExtra(EXTRA_TEXTO) ?: "Viaje en curso"
    try {
      val n = notificacion(texto)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        startForeground(ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION)
      } else {
        startForeground(ID, n)
      }
    } catch (e: Exception) {
      // Sin permiso de ubicación o arranque no permitido: la app sigue
      // funcionando con la pantalla encendida.
      Log.w(TAG, "No se pudo pasar a primer plano", e)
      stopSelf()
    }
    return START_NOT_STICKY
  }

  /** Si cierran la app desde recientes, no dejar la notificación colgada. */
  override fun onTaskRemoved(rootIntent: Intent?) {
    stopSelf()
  }

  private fun notificacion(texto: String): Notification {
    val gestor = getSystemService(NotificationManager::class.java)
    if (gestor.getNotificationChannel(CANAL) == null) {
      gestor.createNotificationChannel(
        NotificationChannel(CANAL, "Viaje en curso", NotificationManager.IMPORTANCE_LOW).apply {
          description = "Mantiene los avisos de parada con la pantalla apagada"
          setShowBadge(false)
        }
      )
    }
    val abrir = packageManager.getLaunchIntentForPackage(packageName)?.let {
      PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }
    return Notification.Builder(this, CANAL)
      .setContentTitle("ORIENTA — viaje en curso")
      .setContentText(texto)
      .setSmallIcon(android.R.drawable.ic_menu_mylocation)
      .setOngoing(true)
      .setContentIntent(abrir)
      .build()
  }

  companion object {
    private const val TAG = "OrientaServicio"
    private const val CANAL = "orienta_viaje"
    private const val ID = 2001
    private const val EXTRA_TEXTO = "texto"

    /** Debe llamarse con la app en pantalla (Android 12+ no deja arrancarlo desde atrás). */
    fun iniciar(context: Context, texto: String): Boolean =
      runCatching {
        context.startForegroundService(Intent(context, ServicioNavegacion::class.java).putExtra(EXTRA_TEXTO, texto))
      }.onFailure { Log.w(TAG, "No se pudo arrancar el servicio", it) }.isSuccess

    fun detener(context: Context) {
      runCatching { context.stopService(Intent(context, ServicioNavegacion::class.java)) }
    }
  }
}
