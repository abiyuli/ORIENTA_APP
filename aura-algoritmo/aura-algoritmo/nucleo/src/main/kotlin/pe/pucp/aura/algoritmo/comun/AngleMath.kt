package pe.pucp.aura.algoritmo.comun

/**
 * Aritmética de ángulos en grados, norte en 0° y sentido horario.
 * Todo el pipeline de rumbo trabaja en este espacio.
 */
object AngleMath {

    /** Lleva cualquier ángulo al rango [0, 360). */
    fun normalize(deg: Double): Double {
        var d = deg % 360
        if (d < 0) d += 360
        return d
    }

    /**
     * Diferencia con signo por el camino más corto, en (-180, 180].
     * Es lo que evita el salto falso al cruzar el norte (359° vs 2°).
     */
    fun difference(from: Double, to: Double): Double {
        var d = (to - from) % 360
        if (d > 180) d -= 360
        if (d <= -180) d += 360
        return d
    }

    fun fromRadians(rad: Double): Double = normalize(Math.toDegrees(rad))
}
