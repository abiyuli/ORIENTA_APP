package pe.pucp.aura.algoritmo.indoor

import pe.pucp.aura.algoritmo.comun.AngleMath
import pe.pucp.aura.algoritmo.comun.Posicionado
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.sin

/**
 * Rumbo "esperado" del lugar donde está el usuario, según el mapa.
 *
 * Con el seguidor actual es el rumbo del tramo de la ruta
 * ([pe.pucp.aura.algoritmo.ruta.SeguidorRuta.rumboDeReferencia]). Devuelve
 * null donde no hay una referencia confiable: cerca de una esquina, en una
 * escalera o un ascensor, o con el usuario desviado.
 */
fun interface ReferenciaRumbo {
    fun rumboEn(posicion: Posicionado, nivel: Int): Double?
}

/**
 * Corrección del rumbo por tramo recto (tipo HDE, *heuristic drift
 * elimination*), con umbrales. Propuesta de Gian (informe del 15/11/2026,
 * pestaña 3, pieza c), adaptada al núcleo actual: se aplica sobre los pasos ya
 * confirmados por [ConfirmadorPasos].
 *
 * ## Qué corrige
 *
 * Un **desfase persistente** entre el rumbo fusionado y la dirección real de
 * marcha: la estructura de acero de la estación que tuerce el campo sin
 * cambiar su módulo, o el teléfono en la mano o en el bolsillo apuntando
 * 15–30° a un lado. Ahí compás y giroscopio están de acuerdo en el valor
 * equivocado, así que ni la compuerta de [HeadingFusion] ni una τ más lenta lo
 * ven. En la UNI (un pasillo recto de ~119 m) es justo lo que abre el PDR
 * hacia una pared.
 *
 * ## Cómo
 *
 * En cada paso se miran los últimos [Config.pasosVentana] rumbos. Si al menos
 * [Config.minimoEnLinea] están a menos de ±[Config.toleranciaRecta] del rumbo
 * central (marcha recta) **y** la media de esos pasos está a menos de
 * [Config.diferenciaMaxima] de la referencia del mapa, el desfase se mueve una
 * fracción [Config.ganancia] hacia ella. Si la diferencia es mayor no se toca:
 * puede ser un desvío real, que tiene que seguir detectándose.
 *
 * "Al menos k de n" y no "todos": el rumbo en el instante del paso alterna
 * ~±5° entre pie izquierdo y derecho y cada pocos segundos el usuario mueve el
 * teléfono. El centro es el medoide, que no se deja arrastrar por un gesto.
 *
 * Sólo se usa en navegación. En la app de mapeo no hay referencia y el mapa
 * se graba con el rumbo crudo.
 */
class CorrectorRumboTramo(var config: Config = Config()) {

    data class Config(
        /** Pasos que forman la ventana de marcha recta. */
        val pasosVentana: Int = 6,
        /** Pasos de la ventana que deben estar en línea para considerarla recta. */
        val minimoEnLinea: Int = 4,
        /** Máxima separación de un paso respecto del rumbo central para estar en línea. (grados) */
        val toleranciaRecta: Double = 10.0,
        /** Diferencia máxima con la referencia para corregir. (grados) */
        val diferenciaMaxima: Double = 25.0,
        /** Fracción de la diferencia que se corrige en cada paso. */
        val ganancia: Double = 0.2,
        /** Tope del desfase acumulado. (grados) */
        val desfaseMaximo: Double = 45.0,
    )

    /** Desfase que se suma al rumbo fusionado. (grados, con signo) */
    var desfase: Double = 0.0
        private set

    /** ¿El último paso corrigió el desfase? Para depurar y para la UI. */
    var corrigiendo: Boolean = false
        private set

    private val ventana = ArrayDeque<Double>()

    fun reset() {
        desfase = 0.0
        corrigiendo = false
        ventana.clear()
    }

    /** Rumbo corregido sin registrar un paso (para mostrar o para el seguidor). */
    fun aplicar(rumboCrudo: Double): Double = AngleMath.normalize(rumboCrudo + desfase)

    /**
     * Registra un paso.
     *
     * @param rumboCrudo rumbo fusionado de [HeadingFusion]. (grados)
     * @param referencia rumbo esperado del mapa en la posición actual, o null.
     * @return rumbo con que proyectar **este** paso. El desfase aprendido aquí
     *   se aplica desde el paso siguiente.
     */
    fun alPaso(rumboCrudo: Double, referencia: Double?): Double {
        val rumbo = aplicar(rumboCrudo)
        ventana.addLast(rumbo)
        while (ventana.size > config.pasosVentana) ventana.removeFirst()

        corrigiendo = false
        if (referencia != null && ventana.size == config.pasosVentana) {
            val centro = medoideCircular(ventana)
            val enLinea = ventana.filter { abs(AngleMath.difference(centro, it)) <= config.toleranciaRecta }
            val recta = enLinea.size >= config.minimoEnLinea
            if (recta) {
                val diferencia = AngleMath.difference(mediaCircular(enLinea), referencia)
                if (abs(diferencia) < config.diferenciaMaxima) {
                    desfase = (desfase + config.ganancia * diferencia)
                        .coerceIn(-config.desfaseMaximo, config.desfaseMaximo)
                    corrigiendo = true
                }
            }
        }
        return rumbo
    }

    companion object {
        /**
         * El rumbo de la lista con menor suma de distancias angulares a los
         * demás: un centro que no se deja arrastrar por un paso atípico.
         */
        fun medoideCircular(rumbos: Collection<Double>): Double =
            rumbos.minBy { a -> rumbos.sumOf { b -> abs(AngleMath.difference(a, b)) } }

        /** Media circular, sin el salto de 0°/360°. (grados, [0, 360)) */
        fun mediaCircular(rumbos: Collection<Double>): Double {
            val s = rumbos.sumOf { sin(Math.toRadians(it)) }
            val c = rumbos.sumOf { cos(Math.toRadians(it)) }
            return AngleMath.fromRadians(atan2(s, c))
        }
    }
}
