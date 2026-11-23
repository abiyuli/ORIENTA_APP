package pe.pucp.aura.algoritmo.campo

import pe.pucp.aura.algoritmo.comun.AngleMath
import pe.pucp.aura.algoritmo.comun.Posicionado
import pe.pucp.aura.algoritmo.mapa.Zona
import kotlin.math.abs

/**
 * Navegación por campo para una zona: área caminable, campo hacia el destino
 * vigente y detector de progreso. Es lo que usa [pe.pucp.aura.algoritmo.navegacion.NavegadorIndoor]
 * cuando la zona lo pide.
 *
 * El corredor se construye una vez por zona y el campo una vez por destino
 * (no cambia al recalcular la ruta, porque el destino es el mismo).
 */
class GuiaCampo(val zona: Zona, val config: Config = Config()) {

    /** Cuándo se usa el campo. */
    enum class Modo {
        /** Nunca: se guía como antes, con la ruta como línea. */
        NUNCA,
        /** Si alguna conexión de la zona trae `ancho` (mapa preparado para esto). */
        AUTOMATICO,
        /** Siempre, con el ancho por defecto donde falte. */
        SIEMPRE,
    }

    data class Config(
        val modo: Modo = Modo.AUTOMATICO,
        val corredor: CorredorZona.Config = CorredorZona.Config(),
        val progreso: DetectorProgreso.Config = DetectorProgreso.Config(),
        /** Radio en que se busca el área caminable desde una posición que quedó fuera. (m) */
        val radioBusqueda: Double = 8.0,
        /**
         * Si la posición estimada sale del área caminable más de este margen,
         * se la devuelve al borde (no se camina a través de paredes). (m)
         * null = no restringir.
         */
        val restringirFueraDe: Double? = 0.5,
        /**
         * Referencia del corrector de rumbo: el eje del pasillo donde está la
         * persona (true) en lugar del tramo de la ruta. Los pasillos más
         * anchos que [anchoMaximoReferencia] (halls) no dan referencia.
         */
        val rumboDelPasillo: Boolean = true,
        val anchoMaximoReferencia: Double = 4.0,
    )

    data class Lectura(
        val consulta: CampoGeodesico.Consulta,
        val resultado: DetectorProgreso.Resultado,
    )

    /**
     * Área caminable. En una estación grande, si un piso pasa del límite de
     * celdas se reintenta con celdas más grandes (0.25 → 0.5 → 1 m).
     */
    val corredor: CorredorZona by lazy {
        var c = config.corredor
        var intento = 0
        while (true) {
            try {
                return@lazy CorredorZona.construir(zona, c)
            } catch (e: IllegalArgumentException) {
                if (++intento > 2) throw e
                c = c.copy(resolucion = c.resolucion * 2)
            }
        }
        @Suppress("UNREACHABLE_CODE")
        error("inalcanzable")
    }
    val detector = DetectorProgreso(config.progreso)

    var campo: CampoGeodesico? = null
        private set
    private var destinoId: String? = null

    /** Prepara el campo hacia el punto [destinoId] (lo reutiliza si es el mismo). */
    fun haciaDestino(destinoId: String, x: Double, y: Double, nivel: Int) {
        if (destinoId != this.destinoId || campo == null) {
            campo = CampoGeodesico.hacia(corredor, x, y, nivel)
            this.destinoId = destinoId
        }
        detector.reiniciar()
    }

    fun soltar() {
        detector.reiniciar()
    }

    /** Un paso más: cuánto falta por el área caminable y si se está avanzando. */
    fun alPaso(p: Posicionado, nivel: Int, longitudPaso: Double): Lectura? {
        val c = campo ?: return null
        val q = c.consultar(p.x, p.y, nivel, config.radioBusqueda)
        val r = detector.alPaso(q.t, q.fueraM, longitudPaso)
        return Lectura(q, r)
    }

    companion object {

        fun aplica(zona: Zona?, modo: Modo): Boolean = when (modo) {
            Modo.NUNCA -> false
            Modo.SIEMPRE -> zona != null && zona.conexiones.isNotEmpty()
            Modo.AUTOMATICO -> zona?.conexiones?.any { it.ancho != null } == true
        }

        /**
         * Frase para reorientar a la persona hacia [rumboSugerido] desde [rumboActual].
         * Usa los mismos cortes que las indicaciones de la ruta (20°, 50°, 130°).
         */
        fun fraseReorientacion(rumboActual: Double?, rumboSugerido: Double?): String {
            if (rumboSugerido == null) return "Te alejaste del camino. Detente y pide ayuda si no reconoces el lugar."
            if (rumboActual == null) return "Te alejaste del camino."
            val d = AngleMath.difference(rumboActual, rumboSugerido)
            val lado = if (d > 0) "derecha" else "izquierda"
            val giro = when {
                abs(d) < 20 -> "Sigue de frente."
                abs(d) < 50 -> "Gira ligeramente a la $lado."
                abs(d) < 130 -> "Gira a la $lado."
                else -> "Date la vuelta."
            }
            return "Te alejaste del camino. $giro"
        }
    }
}
