package pe.pucp.aura.algoritmo

import pe.pucp.aura.algoritmo.indoor.ConfirmadorPasos
import kotlin.test.Test
import kotlin.test.assertEquals

/** Prueba en casa del 18/10/2026: mover el celular no debe avanzar la guía. */
class ConfirmadorPasosTest {

    private fun correr(tiempos: List<Double>): Int {
        val c = ConfirmadorPasos()
        return tiempos.sumOf { c.ofrecer(ConfirmadorPasos.Candidato(0.6, 0.0, it)).size }
    }

    @Test
    fun caminataNormalCuentaTodosLosPasos() {
        assertEquals(10, correr(List(10) { 1.0 + it * 0.55 }))
    }

    @Test
    fun caminataLentaTambien() {
        assertEquals(8, correr(List(8) { 1.0 + it * 1.1 }))
    }

    @Test
    fun movimientosSueltosDelCelularNoCuentan() {
        // Sacudidas aisladas, separadas por 2–10 s, o pares sueltos.
        assertEquals(0, correr(listOf(1.0, 3.5, 3.8, 9.0, 14.0, 14.4, 20.0)))
    }

    @Test
    fun rachaIrregularNoCuenta() {
        // 0,3 s y luego 1,2 s: no es un ritmo de caminata.
        assertEquals(0, correr(listOf(1.0, 1.3, 2.5)))
    }

    @Test
    fun trasUnaPausaSeVuelveAConfirmar() {
        val antes = List(5) { 1.0 + it * 0.5 }
        val sueltoDespues = listOf(10.0)
        assertEquals(5, correr(antes + sueltoDespues))
    }
}
