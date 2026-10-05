package pe.pucp.aura.algoritmo.android.sensores

import android.content.Context
import android.speech.tts.TextToSpeech
import android.util.Log
import java.util.Locale

/**
 * Síntesis de voz para las alertas del módulo outdoor.
 *
 * El PDF define las salidas del módulo como dos mensajes hablados
 * (`Alerta_Pre_Arribo` y `Alerta_Llegada`), y el destinatario del gadget es una
 * persona con discapacidad visual: una alerta que sólo se pinte en pantalla no
 * es una alerta. Se usa el `TextToSpeech` del sistema, que no añade ninguna
 * dependencia.
 */
class Voz(context: Context) {

    private var motor: TextToSpeech? = null

    @Volatile
    var listo: Boolean = false
        private set

    init {
        motor = TextToSpeech(context.applicationContext) { estado ->
            if (estado == TextToSpeech.SUCCESS) {
                // es-PE si el equipo lo tiene; si no, español genérico.
                val motorLocal = motor
                if (motorLocal != null) {
                    val resultado = motorLocal.setLanguage(Locale.forLanguageTag("es-PE"))
                    if (resultado == TextToSpeech.LANG_MISSING_DATA ||
                        resultado == TextToSpeech.LANG_NOT_SUPPORTED
                    ) {
                        motorLocal.setLanguage(Locale.forLanguageTag("es"))
                    }
                }
                listo = true
            } else {
                Log.w(TAG, "TextToSpeech no disponible (estado $estado)")
            }
        }
    }

    /**
     * Locuta un mensaje. [prioritario] interrumpe lo que se esté diciendo: una
     * alerta de desembarque no puede esperar a que termine la anterior.
     */
    fun hablar(texto: String, prioritario: Boolean = true) {
        val motorLocal = motor ?: return
        if (!listo) return
        val modo = if (prioritario) TextToSpeech.QUEUE_FLUSH else TextToSpeech.QUEUE_ADD
        motorLocal.speak(texto, modo, null, "aura-" + texto.hashCode())
    }

    fun liberar() {
        runCatching {
            motor?.stop()
            motor?.shutdown()
        }
        motor = null
        listo = false
    }

    private companion object {
        const val TAG = "AuraVoz"
    }
}
