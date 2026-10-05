package pe.pucp.aura.algoritmo.mapa

/**
 * Ruta mínima sobre el grafo de una zona. En el sistema completo del PDF esto
 * corre en la Raspberry Pi; aquí sirve para verificar en campo que el grafo
 * levantado realmente conecta lo que debe, antes de dar la zona por buena.
 */
object Dijkstra {

    data class Ruta(val camino: List<Punto>, val distancia: Double)

    fun rutaMinima(zona: Zona, desde: String, hasta: String): Ruta? {
        if (desde == hasta) return null
        if (zona.punto(desde) == null || zona.punto(hasta) == null) return null

        val adyacencia = mutableMapOf<String, MutableList<Pair<String, Double>>>()
        zona.puntos.forEach { adyacencia[it.id] = mutableListOf() }
        zona.conexiones.forEach { c ->
            if (adyacencia.containsKey(c.puntoAId) && adyacencia.containsKey(c.puntoBId)) {
                adyacencia[c.puntoAId]?.add(c.puntoBId to c.distancia)
                adyacencia[c.puntoBId]?.add(c.puntoAId to c.distancia)
            }
        }

        val distancias = zona.puntos.associate { it.id to Double.POSITIVE_INFINITY }.toMutableMap()
        val previos = mutableMapOf<String, String>()
        val pendientes = zona.puntos.map { it.id }.toMutableSet()
        distancias[desde] = 0.0

        while (pendientes.isNotEmpty()) {
            val actual = pendientes.minByOrNull { distancias[it] ?: Double.POSITIVE_INFINITY } ?: break
            val distanciaActual = distancias[actual] ?: Double.POSITIVE_INFINITY
            if (distanciaActual.isInfinite()) break

            pendientes.remove(actual)
            if (actual == hasta) break

            adyacencia[actual]?.forEach { (vecino, peso) ->
                val tentativa = distanciaActual + peso
                if (tentativa < (distancias[vecino] ?: Double.POSITIVE_INFINITY)) {
                    distancias[vecino] = tentativa
                    previos[vecino] = actual
                }
            }
        }

        val total = distancias[hasta] ?: return null
        if (total.isInfinite()) return null

        val camino = mutableListOf<Punto>()
        var cursor = hasta
        while (cursor != desde) {
            camino.add(0, zona.punto(cursor) ?: return null)
            cursor = previos[cursor] ?: return null
        }
        zona.punto(desde)?.let { camino.add(0, it) }

        return Ruta(camino, total)
    }
}
