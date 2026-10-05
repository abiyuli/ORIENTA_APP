package pe.pucp.aura.algoritmo.mapa

import pe.pucp.aura.algoritmo.comun.Posicionado
import kotlin.math.abs
import kotlin.math.sqrt

/**
 * Filtro de movimiento: decide si la posición actual corresponde a un punto ya
 * registrado, para no generar registros innecesarios.
 *
 * La altura NO se exige exacta, porque varía según cómo se lleve el celular
 * (en la mano, en el bolsillo, al oído). Sólo cuenta como "otro lugar" cuando
 * la diferencia de altura es grande, que es cuando de verdad indica otro piso.
 */
object PointMatcher {

    data class Match<P : Posicionado>(
        val punto: P,
        /** Distancia en el plano, la que manda. (m) */
        val distanciaXY: Double,
        /** Diferencia de altura, informativa salvo que supere la tolerancia. (m) */
        val deltaZ: Double,
    ) {
        val distancia3D: Double get() = sqrt(distanciaXY * distanciaXY + deltaZ * deltaZ)
    }

    data class Tolerancias(
        /** Radio en el plano dentro del cual se considera "el mismo lugar". (m) */
        var xy: Double = 1.5,
        /** Diferencia de altura por encima de la cual ya es otro nivel. (m) */
        var z: Double = 2.0,
    ) {
        companion object {
            val POR_DEFECTO = Tolerancias()
        }
    }

    fun distanciaXY(a: Posicionado, b: Posicionado): Double {
        val dx = b.x - a.x
        val dy = b.y - a.y
        return sqrt(dx * dx + dy * dy)
    }

    /**
     * Punto ya registrado que corresponde a esta posición, si lo hay.
     * Descarta candidatos cuya diferencia de altura supere la tolerancia Z
     * (mismo XY pero otro piso ⇒ es otro lugar, no un duplicado).
     */
    fun <P : Posicionado> encontrarCercano(
        posicion: Posicionado,
        puntos: List<P>,
        tolerancias: Tolerancias = Tolerancias.POR_DEFECTO,
    ): Match<P>? {
        var mejor: Match<P>? = null
        for (punto in puntos) {
            val dz = abs(posicion.z - punto.z)
            if (dz > tolerancias.z) continue
            val dxy = distanciaXY(posicion, punto)
            if (dxy > tolerancias.xy) continue
            val actual = mejor
            if (actual == null || dxy < actual.distanciaXY) {
                mejor = Match(punto, dxy, dz)
            }
        }
        return mejor
    }

    /**
     * El punto más cercano exista o no dentro de tolerancia — para el
     * indicador en vivo del modo sensado.
     */
    fun <P : Posicionado> masCercano(posicion: Posicionado, puntos: List<P>): Match<P>? {
        var mejor: Match<P>? = null
        for (punto in puntos) {
            val candidato = Match(punto, distanciaXY(posicion, punto), abs(posicion.z - punto.z))
            val actual = mejor
            if (actual == null || candidato.distancia3D < actual.distancia3D) {
                mejor = candidato
            }
        }
        return mejor
    }
}
