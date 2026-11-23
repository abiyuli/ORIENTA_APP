package pe.pucp.aura.algoritmo

import pe.pucp.aura.algoritmo.campo.CampoGeodesico
import pe.pucp.aura.algoritmo.campo.Confianza
import pe.pucp.aura.algoritmo.campo.CorredorZona
import pe.pucp.aura.algoritmo.campo.DetectorProgreso
import pe.pucp.aura.algoritmo.campo.GuiaCampo
import pe.pucp.aura.algoritmo.comun.AngleMath
import pe.pucp.aura.algoritmo.comun.Vector3
import pe.pucp.aura.algoritmo.indoor.MotorInercial
import pe.pucp.aura.algoritmo.mapa.Centro
import pe.pucp.aura.algoritmo.mapa.Conexion
import pe.pucp.aura.algoritmo.mapa.Mapa
import pe.pucp.aura.algoritmo.mapa.Punto
import pe.pucp.aura.algoritmo.mapa.TipoPunto
import pe.pucp.aura.algoritmo.mapa.Zona
import pe.pucp.aura.algoritmo.navegacion.EventoAura
import pe.pucp.aura.algoritmo.navegacion.NavegadorIndoor
import java.io.File
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

/**
 * Navegación por campo: corredor con ancho, campo geodésico (Fast Marching),
 * detector de progreso e integración con el navegador.
 *
 *     ./gradlew :nucleo:test --tests '*CampoTest*'
 */
class CampoTest {

    // ---------- Mapas de prueba ----------

    private fun p(id: String, x: Double, y: Double, z: Double = 0.0, nivel: Int = 0, tipo: TipoPunto = TipoPunto.REFERENCIA) =
        Punto(id = id, nombre = id, tipo = tipo, x = x, y = y, z = z, nivel = nivel)

    private fun c(a: Punto, b: Punto, ancho: Double? = null, distancia: Double? = null) =
        Conexion(puntoAId = a.id, puntoBId = b.id, distancia = distancia ?: hypot(a.x - b.x, a.y - b.y), ancho = ancho)

    /** Pasillo en L: 20 m al norte y 15 m al este. */
    private fun zonaL(): Zona {
        val a = p("a", 0.0, 0.0); val b = p("b", 0.0, 20.0); val d = p("d", 15.0, 20.0, tipo = TipoPunto.DESTINO)
        return Zona(id = "zl", nombre = "L", puntos = listOf(a, b, d), conexiones = listOf(c(a, b, 3.0), c(b, d, 3.0)))
    }

    @Test
    fun `en un pasillo en L la distancia es la caminable y el rumbo apunta a la esquina`() {
        val corredor = CorredorZona.construir(zonaL())
        val campo = CampoGeodesico.hacia(corredor, 15.0, 20.0, 0)
        val q = campo.consultar(0.0, 5.0, 0)
        // Por el eje serían 15 + 15 = 30 m, pero en un pasillo de 3 m el camino
        // más corto corta la esquina interior (1.5, 18.5): 2·√(13.5² + 1.5²) = 27.2 m.
        // Fast Marching de primer orden da un poco más (≈ +1 %).
        assertEquals(27.2, q.t, 0.6)
        assertEquals(0.0, q.fueraM, 1e-9)
        assertEquals(0.0, AngleMath.difference(0.0, assertNotNull(q.rumbo)), 10.0)
        // Ya en el tramo este, el rumbo es el este.
        val q2 = campo.consultar(8.0, 20.0, 0)
        assertEquals(7.0, q2.t, 0.4)
        assertEquals(0.0, AngleMath.difference(90.0, assertNotNull(q2.rumbo)), 10.0)
    }

    @Test
    fun `fuera del area caminable la distancia crece con lo que falta para volver`() {
        val campo = CampoGeodesico.hacia(CorredorZona.construir(zonaL()), 15.0, 20.0, 0)
        val dentro = campo.consultar(0.0, 5.0, 0)
        val fuera = campo.consultar(-5.0, 5.0, 0) // 3.5 m fuera del borde (ancho 3 m)
        assertEquals(3.5, fuera.fueraM, 0.3)
        assertTrue(fuera.t > dentro.t + 3.0)
    }

    /**
     * Dos andenes paralelos a 4 m con anchos de 4 m: sus áreas se tocan, pero en
     * el grafo sólo se comunican por el pasillo de atrás. El campo no debe
     * cruzar por donde no hay paso (regla de las vecinas).
     */
    @Test
    fun `andenes paralelos que se tocan no se comunican por donde no hay paso`() {
        val b = p("b", 0.0, 0.0)
        val n0 = p("n0", 0.0, 4.0); val n1 = p("n1", 40.0, 4.0, tipo = TipoPunto.DESTINO)
        val s0 = p("s0", 10.0, 0.0); val s1 = p("s1", 40.0, 0.0)
        val zona = Zona(
            id = "zp", nombre = "paralelos",
            puntos = listOf(b, n0, n1, s0, s1),
            conexiones = listOf(c(b, n0, 2.0), c(n0, n1, 4.0), c(b, s0, 2.0), c(s0, s1, 4.0)),
        )
        val campo = CampoGeodesico.hacia(CorredorZona.construir(zona), 40.0, 4.0, 0)
        val enSur = campo.consultar(35.0, 0.0, 0)
        // Por el grafo: 25 m al oeste por el andén sur, 10 m hasta b, 4 m al norte, 40 m por el norte = 79 m.
        assertTrue(enSur.t > 70.0, "cruzó entre andenes: T = ${enSur.t}")
        // Y el rumbo sugerido es volver (oeste), no saltar al norte.
        assertEquals(0.0, AngleMath.difference(270.0, assertNotNull(enSur.rumbo)), 20.0)
    }

    @Test
    fun `una escalera une los pisos con su costo`() {
        val e = p("e", 0.0, 0.0); val pie = p("pie", 0.0, 10.0)
        val tope = p("tope", 0.0, 16.0, z = -5.0, nivel = -1)
        val dest = p("dest", 20.0, 16.0, z = -5.0, nivel = -1, tipo = TipoPunto.DESTINO)
        val zona = Zona(
            id = "ze", nombre = "escalera",
            puntos = listOf(e, pie, tope, dest),
            conexiones = listOf(c(e, pie, 3.0), c(pie, tope, distancia = 8.0), c(tope, dest, 3.0)),
        )
        val corredor = CorredorZona.construir(zona)
        assertEquals(1, corredor.portales.size)
        val campo = CampoGeodesico.hacia(corredor, 20.0, 16.0, -1)
        val q = campo.consultar(0.0, 0.0, 0)
        assertEquals(10.0 + 8.0 + 20.0, q.t, 1.2)
        assertEquals(0.0, AngleMath.difference(0.0, assertNotNull(q.rumbo)), 10.0)
    }

    @Test
    fun `en una estacion grande la rejilla se agranda sola para no agotar memoria`() {
        val a = p("a", 0.0, 0.0); val b = p("b", 300.0, 0.0); val d = p("d", 0.0, 300.0, tipo = TipoPunto.DESTINO)
        val zona = Zona(id = "zg", nombre = "grande", puntos = listOf(a, b, d), conexiones = listOf(c(a, b, 4.0), c(a, d, 4.0)))
        val g = GuiaCampo(zona)
        assertEquals(0.5, g.corredor.config.resolucion, 1e-9)
        g.haciaDestino("d", 0.0, 300.0, 0)
        assertEquals(600.0, assertNotNull(g.campo).consultar(300.0, 0.0, 0).t, 6.0)
    }

    // ---------- Detector de progreso ----------

    @Test
    fun `esquivar no es desviarse, volver sobre los pasos si`() {
        val d = DetectorProgreso()
        var t = 50.0
        repeat(10) { t -= 0.7; d.alPaso(t, 0.0, 0.7) }
        assertEquals(Confianza.EN_RUTA, d.confianza)
        // Esquive: tres pasos de costado (sin progreso) y vuelta a avanzar.
        repeat(3) { d.alPaso(t, 0.0, 0.7) }
        assertTrue(d.confianza != Confianza.DESVIADO)
        repeat(6) { t -= 0.7; d.alPaso(t, 0.0, 0.7) }
        assertEquals(Confianza.EN_RUTA, d.confianza)
        // Da media vuelta: en unos 4 m declara el desvío, una sola vez.
        var avisos = 0
        repeat(10) { t += 0.7; if (d.alPaso(t, 0.0, 0.7).nuevoDesvio) avisos++ }
        assertEquals(Confianza.DESVIADO, d.confianza)
        assertEquals(1, avisos)
        // Corrige y avanza: vuelve a "en ruta" sin decir nada más.
        var recuperado = false
        repeat(20) { t -= 0.7; if (d.alPaso(t, 0.0, 0.7).recuperado) recuperado = true }
        assertTrue(recuperado)
        assertEquals(Confianza.EN_RUTA, d.confianza)
    }

    @Test
    fun `fuera del area caminable de forma sostenida tambien es desvio`() {
        val d = DetectorProgreso()
        var t = 30.0
        repeat(2) { t -= 0.7; d.alPaso(t, 1.5, 0.7) }
        assertEquals(Confianza.DUDOSO, d.confianza)
        repeat(3) { t -= 0.7; d.alPaso(t, 3.5, 0.7) }
        assertEquals(Confianza.DESVIADO, d.confianza)
    }

    @Test
    fun `frase de reorientacion con los cortes de las indicaciones`() {
        assertEquals("Te alejaste del camino. Date la vuelta.", GuiaCampo.fraseReorientacion(0.0, 180.0))
        assertEquals("Te alejaste del camino. Gira a la derecha.", GuiaCampo.fraseReorientacion(0.0, 90.0))
        assertEquals("Te alejaste del camino. Gira ligeramente a la izquierda.", GuiaCampo.fraseReorientacion(10.0, 330.0))
    }

    // ---------- Mapa ----------

    @Test
    fun `el ancho viaja en el JSON y sin ancho el campo no se activa solo`() {
        val conAncho = Mapa(centros = listOf(Centro(id = "ct", nombre = "c", zonas = listOf(zonaL()))))
        val vuelta = Mapa.desdeJson(conAncho.aJson())
        assertEquals(3.0, vuelta.centros[0].zonas[0].conexiones[0].ancho)
        assertTrue(GuiaCampo.aplica(vuelta.centros[0].zonas[0], GuiaCampo.Modo.AUTOMATICO))

        val ejemplo = Mapa.desdeJson(File("../ejemplos/aura_mapas_ejemplo.json").readText())
        val zona = ejemplo.centros[0].zonas[0]
        assertFalse(GuiaCampo.aplica(zona, GuiaCampo.Modo.AUTOMATICO))
        assertTrue(GuiaCampo.aplica(zona, GuiaCampo.Modo.SIEMPRE))
        assertFalse(ejemplo.aJson().contains("\"ancho\""), "sin ancho, el esquema exportado no cambia")
    }

    // ---------- Navegador ----------

    private class Caminante(val motor: MotorInercial) {
        var t = 0.0
        fun paso(rumbo: Double) {
            muestra(rumbo, 4.0); muestra(rumbo, 0.0)
            t += 0.5
            motor.procesarPasoHardware(t)
        }
        fun pasos(n: Int, rumbo: Double) = repeat(n) { paso(rumbo) }
        private fun muestra(rumbo: Double, a: Double) {
            t += 0.02
            motor.procesarMuestra(
                MotorInercial.Muestra(
                    timestamp = t, aceleracionLineal = Vector3(0.0, a, 0.0), gravedad = Vector3(0.0, 0.0, 9.81),
                    giroscopio = Vector3.ZERO, campoMagnetico = null, rumboSistema = rumbo,
                )
            )
        }
    }

    private fun navegador(zona: Zona, config: NavegadorIndoor.Config = NavegadorIndoor.Config()): Pair<NavegadorIndoor, MutableList<EventoAura>> {
        val motor = MotorInercial(MotorInercial.Config(fuenteRumbo = MotorInercial.FuenteRumbo.SISTEMA, usarPasosDeHardware = true))
        val nav = NavegadorIndoor(motor, config)
        val eventos = mutableListOf<EventoAura>()
        nav.alEvento = { eventos += it }
        nav.cargarMapa(Mapa(centros = listOf(Centro(id = "ct", nombre = "c", zonas = listOf(zona)))))
        assertTrue(nav.seleccionarZona("ct", zona.id))
        return nav to eventos
    }

    @Test
    fun `con campo, un rumbo torcido 15 grados en el pasillo no dispara avisos`() {
        val (nav, eventos) = navegador(zonaL())
        nav.navegarDesde("a", "d")
        assertTrue(nav.estado().campoActivo)
        val c = Caminante(nav.motor)
        c.pasos(28, 15.0) // va al norte con 15° de error (PDR en diagonal)
        assertTrue(eventos.none { it is EventoAura.Desvio || it is EventoAura.RutaRecalculada }, "$eventos")
        assertTrue(nav.estado().confianza != Confianza.DESVIADO)
    }

    @Test
    fun `con campo, ir en sentido contrario avisa una vez hacia donde girar y no repite el inicio`() {
        val (nav, eventos) = navegador(zonaL())
        nav.navegarDesde("a", "d")
        val c = Caminante(nav.motor)
        c.pasos(10, 0.0)
        val antes = eventos.size
        c.pasos(10, 180.0) // media vuelta
        val nuevos = eventos.drop(antes)
        val desvios = nuevos.filterIsInstance<EventoAura.Desvio>()
        assertEquals(1, desvios.size, "$nuevos")
        assertTrue(desvios[0].texto.contains("Date la vuelta"), desvios[0].texto)
        assertTrue(nuevos.none { it is EventoAura.RutaRecalculada || it is EventoAura.RutaIniciada }, "$nuevos")
        assertEquals(Confianza.DESVIADO, nav.estado().confianza)
        // Retoma el camino: vuelve a "en ruta" sin más avisos y llega.
        c.pasos(28, 0.0)
        c.pasos(24, 90.0)
        assertEquals(Confianza.EN_RUTA, nav.estado().confianza)
        assertTrue(eventos.any { it is EventoAura.Llegada }, "$eventos")
    }

    @Test
    fun `sin campo, el recalculo silencioso no repite la indicacion de inicio`() {
        val zonaSinAncho = zonaL().let { z -> z.copy(conexiones = z.conexiones.map { it.copy(ancho = null) }) }
        val (nav, eventos) = navegador(zonaSinAncho, NavegadorIndoor.Config(recalculoSilencioso = true))
        nav.navegarDesde("a", "d")
        assertFalse(nav.estado().campoActivo)
        val c = Caminante(nav.motor)
        c.pasos(6, 0.0)
        c.pasos(14, 270.0) // se va al oeste, fuera del pasillo
        assertTrue(eventos.any { it is EventoAura.Desvio }, "$eventos")
        assertTrue(eventos.none { it is EventoAura.RutaRecalculada }, "$eventos")
    }

    @Test
    fun `un letrero corrige solo el avance y no calibra la zancada`() {
        // Pasillo recto de 40 m al norte con el destino al final.
        val a = p("a", 0.0, 0.0); val m = p("m", 0.0, 30.0, tipo = TipoPunto.REFERENCIA)
        val d = p("d", 0.0, 40.0, tipo = TipoPunto.DESTINO)
        val zona = Zona(id = "zr", nombre = "recta", puntos = listOf(a, m, d), conexiones = listOf(c(a, m, 3.0), c(m, d, 3.0)))
        val (nav, _) = navegador(zona)
        nav.navegarDesde("a", "d")
        val factor = nav.motor.zancada.factor
        val c = Caminante(nav.motor)
        c.pasos(20, 10.0) // ~14 m con 10° de error: queda corrido al este
        val antes = nav.motor.pdr.posicion
        // Lee el letrero de "m" (y = 30) desde unos 4 m: está en y ≈ 26.
        val (dx, dy) = assertNotNull(nav.confirmarPosicionPorLetrero("m", distanciaM = 4.0))
        val despues = nav.motor.pdr.posicion
        assertEquals(26.0, despues.y, 0.3)
        assertEquals(0.0, dx, 1e-6, "sólo a lo largo: el costado no se toca")
        assertEquals(antes.x, despues.x, 1e-6)
        assertTrue(dy > 5.0)
        assertEquals(factor, nav.motor.zancada.factor, 1e-12)
    }
}
