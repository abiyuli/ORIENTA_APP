package pe.pucp.aura.algoritmo.outdoor

import kotlinx.serialization.Serializable

/**
 * Módulo outdoor de monitoreo de trayecto (PDF §2 y §3.2.1): geofencing punto a
 * punto entre estaciones, con alerta de pre-arribo a ~300 m y de arribo final a
 * ~50 m.
 *
 * Implementa el `monitorear_trayecto_estaciones` del pseudocódigo, con tres
 * salvaguardas que el pseudocódigo no contempla y que en la calle son la
 * diferencia entre una alerta útil y una peligrosa:
 *
 *  - **Filtro por precisión.** Con un fix de ±200 m (celda de red, o GNSS bajo
 *    un paso a desnivel) la distancia calculada no distingue 50 m de 250 m.
 *    Anunciar "ha llegado" en esas condiciones haría bajar al usuario en la
 *    estación equivocada, así que las lecturas malas no avanzan la máquina.
 *  - **Histéresis.** El ruido del GNSS hace oscilar la distancia varios metros
 *    por segundo; sin histéresis el estado iría y volvería en el borde de los
 *    300 m.
 *  - **Progresión monótona.** Cada alerta se emite una sola vez por trayecto,
 *    como los banderines `alerta_prearribo_emitida` / `alerta_llegada_emitida`
 *    del PDF, y el estado no retrocede salvo que el bus se aleje de verdad.
 */
class MonitorTrayecto(var config: Config = Config()) {

    data class Config(
        /** Radio del perímetro externo de la estación. (m) */
        var radioPreArribo: Double = 300.0,
        /** Radio del andén. (m) */
        var radioLlegada: Double = 50.0,
        /** Margen para no rearmar el estado en el borde. (m) */
        var histeresis: Double = 40.0,
        /** Lecturas peores que esto no mueven la máquina de estados. (m) */
        var precisionMaxima: Double = 75.0,
    )

    @Serializable
    enum class Estado {
        SIN_DESTINO,
        EN_TRANSITO,
        PRE_ARRIBO,
        LLEGADA,
    }

    @Serializable
    enum class TipoAlerta { PRE_ARRIBO, LLEGADA }

    data class Destino(val nombre: String, val lat: Double, val lng: Double)

    /** Alerta auditiva a emitir por TTS. El texto es el literal del PDF §2. */
    data class Alerta(
        val tipo: TipoAlerta,
        val estacion: String,
        val distanciaM: Double,
        val mensaje: String,
    )

    var destino: Destino? = null
        private set

    var estado: Estado = Estado.SIN_DESTINO
        private set

    /** Distancia a la meta en la última lectura aceptada. (m) */
    var distanciaM: Double = Double.NaN
        private set

    /** Rumbo hacia la meta en la última lectura aceptada. (grados) */
    var rumboM: Double = Double.NaN
        private set

    /** Precisión de la última lectura aceptada. (m) */
    var precisionM: Double = Double.NaN
        private set

    /** Lecturas ignoradas por precisión insuficiente desde el último destino. */
    var lecturasIgnoradas: Int = 0
        private set

    /**
     * Intervalo de muestreo que corresponde a la distancia actual (PDF §3.2.2).
     * Lejos de la meta vale 10 s; en la fase de llegada, 1 s.
     */
    val intervaloMs: Long
        get() = if (distanciaM.isNaN()) 10_000L else Geo.intervaloMuestreoMs(distanciaM)

    /** Fijación de ruta (PDF §2, etapa 1). */
    fun fijarDestino(nombre: String, lat: Double, lng: Double) {
        destino = Destino(nombre, lat, lng)
        estado = Estado.EN_TRANSITO
        distanciaM = Double.NaN
        rumboM = Double.NaN
        precisionM = Double.NaN
        lecturasIgnoradas = 0
    }

    /** Cierre de trayecto (PDF §2, etapa 5). */
    fun limpiar() {
        destino = null
        estado = Estado.SIN_DESTINO
        distanciaM = Double.NaN
        rumboM = Double.NaN
        precisionM = Double.NaN
        lecturasIgnoradas = 0
    }

    /**
     * Procesa una lectura GNSS. Devuelve la alerta a locutar, o null si no hay
     * nada nuevo que anunciar.
     */
    fun actualizar(lat: Double, lng: Double, precision: Double): Alerta? {
        val meta = destino ?: return null

        if (!precision.isFinite() || precision <= 0 || precision > config.precisionMaxima) {
            lecturasIgnoradas++
            return null
        }

        val d = Geo.haversine(lat, lng, meta.lat, meta.lng)
        distanciaM = d
        rumboM = Geo.rumboInicial(lat, lng, meta.lat, meta.lng)
        precisionM = precision

        return when (estado) {
            Estado.SIN_DESTINO, Estado.LLEGADA -> null

            Estado.EN_TRANSITO ->
                if (d <= config.radioPreArribo) {
                    // Puede entrarse directamente en zona de andén si el primer
                    // fix bueno llega ya encima de la estación.
                    if (d <= config.radioLlegada && precision <= config.radioLlegada) {
                        estado = Estado.LLEGADA
                        alertaLlegada(meta, d)
                    } else {
                        estado = Estado.PRE_ARRIBO
                        alertaPreArribo(meta, d)
                    }
                } else {
                    null
                }

            Estado.PRE_ARRIBO -> when {
                // Anunciar el andén exige un fix que de verdad resuelva 50 m.
                d <= config.radioLlegada && precision <= config.radioLlegada -> {
                    estado = Estado.LLEGADA
                    alertaLlegada(meta, d)
                }
                // El bus se alejó de verdad (pasó de largo, o se reasignó ruta):
                // se rearma para poder volver a avisar.
                d > config.radioPreArribo + config.histeresis -> {
                    estado = Estado.EN_TRANSITO
                    null
                }
                else -> null
            }
        }
    }

    private fun alertaPreArribo(meta: Destino, d: Double) =
        Alerta(TipoAlerta.PRE_ARRIBO, meta.nombre, d, "Próxima parada: ${meta.nombre}")

    private fun alertaLlegada(meta: Destino, d: Double) =
        Alerta(
            TipoAlerta.LLEGADA, meta.nombre, d,
            "Ha llegado a ${meta.nombre}. Prepárese para desembarcar.",
        )
}
