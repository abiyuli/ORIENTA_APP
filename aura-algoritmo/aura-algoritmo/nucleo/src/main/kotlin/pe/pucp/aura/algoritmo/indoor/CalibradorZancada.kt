package pe.pucp.aura.algoritmo.indoor

import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.sin

/**
 * Calibración automática de la longitud de paso contra el mapa.
 *
 * El coeficiente K de Weinberg se ajusta a mano en el modo mapeo, para la
 * persona que mapea. Pero en la aplicación real el mapa lo recorre **otra**
 * persona, con otra estatura, otro ritmo y, en el caso de AURA, muy
 * posiblemente con bastón y pasos más cortos. Con el K del que mapeó, un
 * usuario que da pasos un 20 % más cortos llega al final de un pasillo de 30 m
 * cuando el PDR todavía cree que le faltan 6 m.
 *
 * Cada vez que el usuario pasa por un punto de posición conocida — un anclaje
 * confirmado, o una esquina reconocida por el [pe.pucp.aura.algoritmo.ruta.SeguidorRuta] —
 * se compara la distancia real entre esa referencia y la anterior (que da el
 * mapa) con la que midieron los pasos. El cociente es el error de escala de la
 * zancada, y se va incorporando con una media exponencial.
 *
 * Sólo se aprende de tramos largos y casi rectos: en un tramo con curvas la
 * distancia en línea recta no representa lo andado, y en uno corto el error de
 * contar un paso de más o de menos domina el resultado.
 */
class CalibradorZancada(var config: Config = Config()) {

    data class Config(
        /** Tramos más cortos que esto no informan. (m) */
        var distanciaMinima: Double = 8.0,
        /** Desplazamiento / camino andado mínimo para considerar el tramo recto. */
        var rectitudMinima: Double = 0.85,
        /** Peso de cada tramo nuevo en la media exponencial. */
        var peso: Double = 0.35,
        /** Límites del factor, para que un anclaje mal tocado no lo arruine. */
        var factorMinimo: Double = 0.65,
        var factorMaximo: Double = 1.45,
        /** Discrepancia máxima que se acepta en un solo tramo, como cociente. */
        var discrepanciaMaxima: Double = 1.6,
    )

    /** Factor que multiplica la longitud estimada por Weinberg. */
    var factor: Double = 1.0
        private set

    /** Tramos que ya contribuyeron a la calibración. */
    var tramosUsados: Int = 0
        private set

    /**
     * Pasos desde la última referencia. Se guardan uno a uno, con su instante,
     * porque una esquina se reconoce uno o dos pasos después de doblarla: esos
     * pasos pertenecen ya al tramo siguiente y no deben inflar el anterior.
     */
    private class PasoRegistrado(val t: Double, val dx: Double, val dy: Double, val largo: Double)

    private val pasos = ArrayDeque<PasoRegistrado>()

    /** Restaura un factor guardado de una sesión anterior del mismo usuario. */
    fun restaurar(factorGuardado: Double) {
        if (factorGuardado.isFinite()) {
            factor = factorGuardado.coerceIn(config.factorMinimo, config.factorMaximo)
        }
    }

    fun reset() {
        factor = 1.0
        tramosUsados = 0
        reiniciarTramo()
    }

    /** Empieza a medir un tramo nuevo desde la referencia actual. */
    fun reiniciarTramo() {
        pasos.clear()
    }

    /**
     * Acumula un paso ya escalado con [factor], tal como lo aplicó el PDR.
     *
     * @param timestamp instante del paso; sin él, el paso cuenta siempre para
     *   el tramo en curso.
     */
    fun registrarPaso(longitud: Double, rumboGrados: Double, timestamp: Double = Double.NEGATIVE_INFINITY) {
        if (!longitud.isFinite() || !rumboGrados.isFinite()) return
        val rad = Math.toRadians(rumboGrados)
        pasos.addLast(PasoRegistrado(timestamp, longitud * sin(rad), longitud * cos(rad), longitud))
        // Tope de seguridad: un tramo de 1 000 pasos ya no calibra nada útil.
        while (pasos.size > 1_000) pasos.removeFirst()
    }

    /**
     * Cierra el tramo en una referencia conocida y ajusta el factor si el tramo
     * sirve. Siempre deja el siguiente tramo empezado desde aquí.
     *
     * @param distanciaReal distancia en línea recta entre la referencia
     *   anterior y ésta, según el mapa. (m)
     * @param hasta instante en que se pasó por la referencia. Los pasos
     *   posteriores no cuentan para este tramo: quedan como comienzo del
     *   siguiente.
     * @return true si el tramo se usó para calibrar.
     */
    fun cerrarTramo(distanciaReal: Double, hasta: Double = Double.POSITIVE_INFINITY): Boolean {
        val delTramo = pasos.filter { it.t <= hasta }
        val siguientes = pasos.filter { it.t > hasta }
        pasos.clear()
        pasos.addAll(siguientes)

        val medido = hypot(delTramo.sumOf { it.dx }, delTramo.sumOf { it.dy })
        val camino = delTramo.sumOf { it.largo }
        val rectitud = if (camino > 0) medido / camino else 0.0

        if (!distanciaReal.isFinite() || distanciaReal < config.distanciaMinima) return false
        if (rectitud < config.rectitudMinima || medido < 1.0) return false

        val cociente = distanciaReal / medido
        // Un cociente absurdo es un anclaje en el punto equivocado, no una
        // zancada distinta: se ignora en vez de aprenderlo.
        if (cociente > config.discrepanciaMaxima || cociente < 1 / config.discrepanciaMaxima) return false

        val objetivo = factor * cociente
        factor = (factor + config.peso * (objetivo - factor))
            .coerceIn(config.factorMinimo, config.factorMaximo)
        tramosUsados++
        return true
    }
}
