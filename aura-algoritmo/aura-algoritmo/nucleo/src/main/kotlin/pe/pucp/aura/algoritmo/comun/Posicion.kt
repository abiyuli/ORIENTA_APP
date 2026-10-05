package pe.pucp.aura.algoritmo.comun

/** Cualquier cosa con posición dentro de la zona. */
interface Posicionado {
    val x: Double
    val y: Double
    val z: Double
}

data class Posicion(
    override val x: Double = 0.0,
    override val y: Double = 0.0,
    override val z: Double = 0.0,
) : Posicionado {
    companion object {
        val ORIGEN = Posicion()
    }
}
