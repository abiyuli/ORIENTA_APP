package pe.pucp.aura.algoritmo

import pe.pucp.aura.algoritmo.indoor.DetectorAscensorInercial
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.sin
import kotlin.random.Random
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * Detector de pisos sin barómetro (solo ascensor). Mismos casos que
 * herramientas/pisos/probar_sintetico.py: 50 Hz, sesgo 0,05 m/s², semilla fija.
 * En la prueba de campo del 7/10/2026 el detector anterior marcó 30 pisos.
 */
class PisosSinBarometroTest {

    private val fs = 50
    private val dt = 1.0 / fs

    private fun correr(senal: List<Double>): List<Double> {
        val d = DetectorAscensorInercial()
        val eventos = mutableListOf<Double>()
        senal.forEachIndexed { i, a -> d.process(a, dt, i * dt)?.let { eventos += it } }
        return eventos
    }

    private fun Random.gauss(s: Double): Double {
        // Box-Muller
        val u = nextDouble(1e-12, 1.0); val v = nextDouble()
        return s * kotlin.math.sqrt(-2 * kotlin.math.ln(u)) * cos(2 * PI * v)
    }

    private fun quieto(n: Int, r: Random, s: Double = 0.03) = List(n) { 0.05 + r.gauss(s) }

    private fun ascensor(h: Double, r: Random, amax: Double = 0.8, tacc: Double = 1.5): List<Double> {
        val vmax = amax * tacc
        val tcr = (abs(h) - vmax * tacc) / vmax
        val s = if (h > 0) 1 else -1
        val n = ((tacc + 0.5) * fs).toInt()
        val rampa = List(n) { i -> 0.5 - 0.5 * cos(PI * min(1.0, min(i / (0.5 * fs), (n - i) / (0.5 * fs)))) }
        return quieto(6 * fs, r) +
            rampa.map { 0.05 + s * amax * it + r.gauss(0.03) } +
            quieto((tcr * fs).toInt(), r, 0.04) +
            rampa.map { 0.05 - s * amax * it + r.gauss(0.03) } +
            quieto(6 * fs, r)
    }

    @Test
    fun ascensorSubeYBajaConAlturaCorrecta() {
        repeat(10) { k ->
            val sube = correr(ascensor(10.5, Random(k)))
            assertEquals(1, sube.size, "subida $k: $sube")
            assertTrue(abs(sube[0] - 10.5) < 1.0, "subida $k: ${sube[0]}")
            val baja = correr(ascensor(-3.5, Random(100 + k), amax = 0.6, tacc = 1.2))
            assertEquals(1, baja.size, "bajada $k: $baja")
            assertTrue(abs(baja[0] + 3.5) < 1.0, "bajada $k: ${baja[0]}")
        }
    }

    @Test
    fun ningunPisoFalsoQuietoCaminandoEnBusOMoviendoElCelular() {
        repeat(10) { k ->
            val r = Random(k)
            val casos = mapOf(
                "quieto 5 min" to List(300 * fs) { i -> 0.05 + 0.0002 * i / fs + r.gauss(0.04) },
                "caminar 2 min" to quieto(3 * fs, r) + List(120 * fs) { i -> 0.05 + 2.0 * sin(2 * PI * 1.9 * i / fs) + r.gauss(0.4) },
                "bus 5 min" to quieto(3 * fs, r) + List(300 * fs) {
                    var a = 0.05 + r.gauss(0.35)
                    if (r.nextDouble() < 0.002) a += (if (r.nextBoolean()) 1 else -1) * r.nextDouble(1.0, 4.0)
                    a
                },
                "sentarse x10" to quieto(3 * fs, r) + (1..10).flatMap {
                    List((0.4 * fs).toInt()) { 0.05 - 1.5 + r.gauss(0.05) } +
                        List((0.4 * fs).toInt()) { 0.05 + 1.5 + r.gauss(0.05) } + quieto(4 * fs, r)
                },
                "balanceo lento 3 min" to List(180 * fs) { i -> 0.05 + 0.25 * sin(2 * PI * 0.1 * i / fs) + r.gauss(0.05) },
            )
            for ((nombre, senal) in casos) {
                assertEquals(emptyList(), correr(senal), "$nombre (semilla $k)")
            }
        }
    }
}
