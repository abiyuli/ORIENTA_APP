package pe.pucp.aura.algoritmo

import pe.pucp.aura.algoritmo.comun.Posicion
import pe.pucp.aura.algoritmo.comun.Vector3
import pe.pucp.aura.algoritmo.indoor.MotorInercial
import pe.pucp.aura.algoritmo.mapa.Centro
import pe.pucp.aura.algoritmo.mapa.Conexion
import pe.pucp.aura.algoritmo.mapa.CorreccionEspejo
import pe.pucp.aura.algoritmo.mapa.Mapa
import pe.pucp.aura.algoritmo.mapa.Punto
import pe.pucp.aura.algoritmo.mapa.TipoPunto
import pe.pucp.aura.algoritmo.mapa.Zona
import pe.pucp.aura.algoritmo.ruta.PlanificadorRuta
import pe.pucp.aura.algoritmo.ruta.TipoIndicacion
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.sin
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs

/**
 * Compatibilidad con lo ya grabado y arranque de la navegación en altura.
 */
class CompatibilidadTest {

    /** Simula el mapeo con el compás espejado de la versión anterior: rumbo = 270° − real. */
    private fun grabarConVersionAnterior(tramos: List<Pair<Double, Double>>): List<Posicion> {
        var x = 0.0
        var y = 0.0
        val puntos = mutableListOf(Posicion())
        for ((rumboReal, metros) in tramos) {
            val viejo = Math.toRadians(270.0 - rumboReal)
            x += metros * sin(viejo)
            y += metros * cos(viejo)
            puntos += Posicion(x, y, 0.0)
        }
        return puntos
    }

    private fun zonaDe(posiciones: List<Posicion>): Zona {
        val puntos = posiciones.mapIndexed { i, p ->
            Punto(id = "p$i", nombre = "P$i", tipo = TipoPunto.REFERENCIA, x = p.x, y = p.y, z = p.z)
        }
        val conexiones = (0 until puntos.size - 1).map { i ->
            val a = puntos[i]
            val b = puntos[i + 1]
            Conexion(puntoAId = a.id, puntoBId = b.id, distancia = hypot(b.x - a.x, b.y - a.y))
        }
        return Zona(id = "zn", nombre = "Z", puntos = puntos, conexiones = conexiones)
    }

    @Test
    fun `un mapa de la version anterior daba los giros al reves y la correccion lo arregla`() {
        // Recorrido real: 10 m al norte y luego 5 m al este (giro a la DERECHA).
        val zonaVieja = zonaDe(grabarConVersionAnterior(listOf(0.0 to 10.0, 90.0 to 5.0)))
        val planificador = PlanificadorRuta()

        val antes = assertIs<PlanificadorRuta.Resultado.Ok>(planificador.entrePuntos("ct", zonaVieja, "p0", "p2")).ruta
        assertEquals(TipoIndicacion.GIRO_IZQUIERDA, antes.indicaciones[1].tipo, "el espejo invierte el giro")

        val corregida = CorreccionEspejo.corregirZona(zonaVieja)
        assertEquals(0.0, corregida.puntos[1].x, 1e-9)
        assertEquals(10.0, corregida.puntos[1].y, 1e-9)
        assertEquals(5.0, corregida.puntos[2].x, 1e-9)
        assertEquals(10.0, corregida.puntos[2].y, 1e-9)

        val despues = assertIs<PlanificadorRuta.Resultado.Ok>(planificador.entrePuntos("ct", corregida, "p0", "p2")).ruta
        assertEquals(TipoIndicacion.GIRO_DERECHA, despues.indicaciones[1].tipo)
        assertEquals(antes.distanciaTotalM, despues.distanciaTotalM, 1e-9, "las distancias no cambian")
    }

    @Test
    fun `aplicar la correccion dos veces deja el mapa como estaba`() {
        val zona = zonaDe(grabarConVersionAnterior(listOf(30.0 to 7.0, 120.0 to 4.0, 200.0 to 9.0)))
        val mapa = Mapa(centros = listOf(Centro(nombre = "C", zonas = listOf(zona))))
        val ida = CorreccionEspejo.corregirMapa(mapa)
        val vuelta = CorreccionEspejo.corregirMapa(ida)
        assertEquals(mapa, vuelta)
    }

    @Test
    fun `se puede corregir solo algunas zonas`() {
        val a = zonaDe(listOf(Posicion(), Posicion(3.0, 1.0, 0.0))).copy(id = "a")
        val b = zonaDe(listOf(Posicion(), Posicion(3.0, 1.0, 0.0))).copy(id = "b")
        val mapa = Mapa(centros = listOf(Centro(nombre = "C", zonas = listOf(a, b))))
        val r = CorreccionEspejo.corregirMapa(mapa, zonas = setOf("a"))
        assertEquals(-1.0, r.centros[0].zonas[0].puntos[1].x, 1e-9)
        assertEquals(3.0, r.centros[0].zonas[1].puntos[1].x, 1e-9, "la zona b no se toca")
    }

    // ---------- Arranque en altura ----------

    @Test
    fun `al arrancar en el anden la altura parte de la del punto`() {
        val motor = MotorInercial()
        motor.tieneBarometro = true
        motor.iniciarEn(Posicion(22.0, 40.0, 4.2), 1)

        // Llega primero una lectura calculada con la referencia VIEJA (el
        // usuario había subido 3 m desde el origen anterior): se descarta.
        motor.procesarAltitudBarometrica(3.0, 0.0)
        var t = 0.0
        repeat(200) {
            t += 0.05
            motor.procesarMuestra(MotorInercial.Muestra(t, Vector3.ZERO, Vector3(0.0, 0.0, 9.81), Vector3.ZERO, null))
            if (it % 2 == 0) motor.procesarAltitudBarometrica(0.0, t) // referencia nueva: 0 m de desnivel
        }
        assertEquals(4.2, motor.pdr.posicion.z, 0.15)
        assertEquals(1, motor.pdr.nivel)
    }
}
