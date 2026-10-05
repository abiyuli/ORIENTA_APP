package pe.pucp.aura.algoritmo.comun

/** Vector triaxial. Mantiene los algoritmos libres de tipos de Android. */
data class Vector3(val x: Double, val y: Double, val z: Double) {
    val magnitude: Double get() = Math.sqrt(x * x + y * y + z * z)

    fun dot(otro: Vector3): Double = x * otro.x + y * otro.y + z * otro.z

    /** Producto vectorial this × otro. */
    fun cross(otro: Vector3): Vector3 = Vector3(
        y * otro.z - z * otro.y,
        z * otro.x - x * otro.z,
        x * otro.y - y * otro.x,
    )

    /** Vector unitario en la misma dirección, o null si es (casi) nulo. */
    fun normalizado(): Vector3? {
        val n = magnitude
        return if (n > 1e-9) Vector3(x / n, y / n, z / n) else null
    }

    /**
     * Componente de este vector en la dirección de [eje], con signo.
     *
     * Se usa para sacar la aceleración **vertical de verdad**: proyectando la
     * aceleración lineal sobre el vector gravedad, el resultado es vertical
     * lleve el teléfono como lo lleve. Tomar sin más la componente Z del
     * dispositivo sólo coincide con la vertical si el teléfono va perfectamente
     * plano, que es justo lo que no pasa caminando con él en la mano.
     */
    fun proyectarSobre(eje: Vector3): Double {
        val norma = eje.magnitude
        return if (norma > 1e-6) dot(eje) / norma else 0.0
    }

    companion object {
        val ZERO = Vector3(0.0, 0.0, 0.0)
    }
}
