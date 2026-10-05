package pe.pucp.aura.algoritmo.android.sensores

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
 * Servicio en primer plano que sostiene el monitoreo de trayecto.
 *
 * No contiene lógica: el monitoreo vive en `MonitorExterior`, dentro del
 * proceso de la app. Lo que aporta este servicio es el permiso implícito para
 * seguir recibiendo ubicación cuando la app deja de estar en pantalla.
 *
 * Sin él, el módulo outdoor sólo funcionaría con la app abierta y mirándola:
 * desde Android 8 el sistema limita la ubicación en segundo plano a unas pocas
 * lecturas por hora, de modo que un usuario con el teléfono en el bolsillo se
 * pasaría su estación sin que sonara ninguna alerta. El documento del módulo
 * indoor pide exactamente esto — "un servicio en primer plano, necesario para
 * un muestreo continuo sin restricciones del sistema operativo" — y vale igual
 * para el muestreo GNSS del trayecto.
 */
class ServicioTrayecto : Service() {

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val texto = intent?.getStringExtra(EXTRA_TEXTO) ?: "Monitoreando el trayecto"
        try {
            val notificacion = construirNotificacion(texto)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                // Desde Android 14 el tipo es obligatorio y debe coincidir con
                // el declarado en el manifiesto.
                startForeground(
                    ID_NOTIFICACION, notificacion,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION,
                )
            } else {
                startForeground(ID_NOTIFICACION, notificacion)
            }
        } catch (e: Exception) {
            // Si el sistema rechaza el servicio (permiso de ubicación revocado
            // entre medias, restricción de arranque en segundo plano), es
            // preferible seguir sin él que tirar la app abajo: el monitoreo
            // funciona igual mientras la pantalla esté encendida.
            Log.w(TAG, "No se pudo pasar a primer plano", e)
            stopSelf()
            return START_NOT_STICKY
        }
        // No se relanza solo: sin destino fijado no tendría nada que vigilar.
        return START_NOT_STICKY
    }

    private fun construirNotificacion(texto: String): Notification {
        val gestor = getSystemService(NotificationManager::class.java)
        if (gestor.getNotificationChannel(CANAL) == null) {
            gestor.createNotificationChannel(
                NotificationChannel(
                    CANAL,
                    "Monitoreo de trayecto",
                    // Baja: la alerta que importa es la de voz, no un zumbido.
                    NotificationManager.IMPORTANCE_LOW,
                ).apply {
                    description = "Avisos de llegada a la estación de destino"
                    setShowBadge(false)
                }
            )
        }

        val abrir = packageManager.getLaunchIntentForPackage(packageName)?.let {
            PendingIntent.getActivity(
                this, 0, it,
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
        }

        return Notification.Builder(this, CANAL)
            .setContentTitle("AURA — trayecto en curso")
            .setContentText(texto)
            .setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setOngoing(true)
            .setContentIntent(abrir)
            .build()
    }

    companion object {
        private const val TAG = "AuraServicioTrayecto"
        private const val CANAL = "aura_trayecto"
        private const val ID_NOTIFICACION = 1001
        private const val EXTRA_TEXTO = "texto"

        /** Arranca o actualiza el servicio. Debe llamarse con la app en pantalla. */
        fun iniciar(context: Context, texto: String) {
            val intent = Intent(context, ServicioTrayecto::class.java).putExtra(EXTRA_TEXTO, texto)
            runCatching { context.startForegroundService(intent) }
                .onFailure { Log.w(TAG, "No se pudo arrancar el servicio", it) }
        }

        fun detener(context: Context) {
            runCatching { context.stopService(Intent(context, ServicioTrayecto::class.java)) }
        }
    }
}
