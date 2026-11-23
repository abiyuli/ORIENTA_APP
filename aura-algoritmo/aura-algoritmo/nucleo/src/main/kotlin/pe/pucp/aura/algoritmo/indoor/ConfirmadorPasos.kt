package pe.pucp.aura.algoritmo.indoor

/**
 * Deja pasar un paso solo si forma parte de una caminata.
 *
 * Prueba en casa del 18/10/2026: moviendo solo el celular (unos centímetros,
 * sin caminar) el detector contaba "pasos" sueltos y la guía decía que ya se
 * habían avanzado 2–3 m. Al caminar, en cambio, los pasos llegan en racha y con
 * ritmo parejo (0,3–1,3 s entre uno y otro).
 *
 * Regla: los primeros pasos de una racha se guardan; cuando hay
 * [pasosParaConfirmar] seguidos con ritmo de caminata, se entregan todos juntos
 * (con el rumbo y la hora de cada uno, así la posición no pierde nada). Si la
 * racha se corta antes, se descartan. Ya confirmada la caminata, cada paso pasa
 * directo hasta que haya una pausa mayor que [pausaMax].
 */
class ConfirmadorPasos(
    val pasosParaConfirmar: Int = 3,
    val intervaloMax: Double = 1.3,
    val pausaMax: Double = 1.6,
    /** Máxima razón entre el intervalo más largo y el más corto de la racha. */
    val irregularidadMax: Double = 2.2,
) {
    data class Candidato(val longitud: Double, val rumbo: Double, val timestamp: Double)

    private val pendientes = ArrayDeque<Candidato>()
    private var caminando = false
    private var ultimo = Double.NEGATIVE_INFINITY

    /** Pasos descartados (para el registro). */
    var descartados: Int = 0
        private set

    fun reset() {
        pendientes.clear()
        caminando = false
        ultimo = Double.NEGATIVE_INFINITY
    }

    /** Ofrece un paso detectado; devuelve los pasos que hay que aplicar ahora. */
    fun ofrecer(c: Candidato): List<Candidato> {
        if (pasosParaConfirmar <= 1) return listOf(c)
        val dt = c.timestamp - ultimo
        ultimo = c.timestamp
        if (caminando) {
            if (dt <= pausaMax) return listOf(c)
            caminando = false // pausa: la siguiente racha se vuelve a confirmar
        }
        if (dt > intervaloMax) {
            descartados += pendientes.size
            pendientes.clear()
        }
        pendientes.addLast(c)
        if (pendientes.size < pasosParaConfirmar) return emptyList()

        val intervalos = pendientes.zipWithNext { a, b -> b.timestamp - a.timestamp }
        val regular = intervalos.max() <= irregularidadMax * intervalos.min()
        if (!regular) {
            // Se descarta el más viejo y se sigue esperando.
            pendientes.removeFirst()
            descartados++
            return emptyList()
        }
        caminando = true
        val todos = pendientes.toList()
        pendientes.clear()
        return todos
    }
}
