package pe.pucp.aura.algoritmo

import pe.pucp.aura.algoritmo.comun.*
import pe.pucp.aura.algoritmo.indoor.*
import pe.pucp.aura.algoritmo.mapa.*
import pe.pucp.aura.algoritmo.outdoor.*
import kotlin.math.abs
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Mismos casos que las pruebas de la versión web (test/fusion.test.js) y de la
 * versión iOS, para que las tres implementaciones del pipeline se comporten
 * igual.
 *
 *   gradle :fusion:test
 */
class FusionTest {

    // ---------- AngleMath ----------

    @Test
    fun `normalize envuelve a 0-360`() {
        assertEquals(10.0, AngleMath.normalize(370.0), 1e-9)
        assertEquals(350.0, AngleMath.normalize(-10.0), 1e-9)
        assertEquals(0.0, AngleMath.normalize(360.0), 1e-9)
    }

    @Test
    fun `difference toma el camino corto cruzando el norte`() {
        assertEquals(20.0, AngleMath.difference(350.0, 10.0), 1e-9)
        assertEquals(-20.0, AngleMath.difference(10.0, 350.0), 1e-9)
        assertEquals(180.0, AngleMath.difference(0.0, 180.0), 1e-9)
    }

    // ---------- HeadingFusion ----------

    @Test
    fun `el integrador acumula deriva sin corregir`() {
        val fusion = HeadingFusion()
        fusion.reset()
        repeat(10) { fusion.integrateGyro(5.0, 1.0) }
        assertEquals(50.0, fusion.gyroHeading, 1e-6)
    }

    @Test
    fun `la correccion acerca el giro al compas`() {
        val fusion = HeadingFusion()
        fusion.reset(0.0)
        fusion.updateGestureSolution(90.0)

        var t = 0.0
        repeat(40) {
            t += 0.25
            fusion.correct(t, accelMagnitude = 0.0, magneticDisturbance = false)
        }
        assertTrue(
            abs(AngleMath.difference(fusion.heading, 90.0)) < 2,
            "debe converger cerca de 90, dio ${fusion.heading}",
        )
    }

    @Test
    fun `la fusion es continua cruzando el norte`() {
        val fusion = HeadingFusion()
        fusion.reset(359.0)
        fusion.updateGestureSolution(2.0)
        fusion.correct(1.0, 0.0, false)
        fusion.correct(1.5, 0.0, false)

        val distanciaANorte = minOf(fusion.heading, 360 - fusion.heading)
        assertTrue(distanciaANorte < 15, "no debe saltar a mitad de circulo, dio ${fusion.heading}")
    }

    @Test
    fun `no corrige antes del intervalo de fusion`() {
        val fusion = HeadingFusion()
        fusion.reset(0.0)
        fusion.updateGestureSolution(90.0)
        assertTrue(!fusion.correct(1.0, 0.0, false), "la primera llamada solo fija la referencia")
        assertTrue(!fusion.correct(1.05, 0.0, false), "0.05s < fusionInterval, no debe corregir")
        assertTrue(fusion.correct(1.3, 0.0, false), "0.3s >= fusionInterval, debe corregir")
    }

    @Test
    fun `tau adaptativo sube con movimiento y con interferencia`() {
        val quieto = HeadingFusion.adaptiveTau(1.0, accelMagnitude = 0.2, magneticDisturbance = false, sensitivity = 0.6)
        val movido = HeadingFusion.adaptiveTau(1.0, accelMagnitude = 5.0, magneticDisturbance = false, sensitivity = 0.6)
        val interferido = HeadingFusion.adaptiveTau(1.0, accelMagnitude = 0.2, magneticDisturbance = true, sensitivity = 0.6)
        assertTrue(movido > quieto, "movido=$movido quieto=$quieto")
        assertTrue(interferido > quieto, "interferido=$interferido quieto=$quieto")
    }

    @Test
    fun `la solucion por gestos gira junto con el campo magnetico`() {
        // No se afirma el cero absoluto de la convención (eso se confirma con el
        // teléfono en la mano contra una brújula real), sino la propiedad que sí
        // debe cumplirse siempre: girar el campo 90° gira el rumbo 90°.
        val gravedad = Vector3(0.0, 0.0, 9.81) // teléfono plano boca arriba
        val haciaY = HeadingFusion.gestureSolution(gravedad, Vector3(0.0, 30.0, 0.0))
        val haciaX = HeadingFusion.gestureSolution(gravedad, Vector3(30.0, 0.0, 0.0))
        val giro = abs(AngleMath.difference(haciaY, haciaX))
        assertEquals(90.0, giro, 1.0, "theta_a debe girar lo mismo que el campo ($haciaY vs $haciaX)")
    }

    // ---------- StepDetector ----------

    @Test
    fun `weinberg crece con la amplitud y respeta limites`() {
        val corto = StepDetector.weinbergLength(2.0, 1.5, 0.5, 0.3, 1.2)
        val largo = StepDetector.weinbergLength(6.0, 0.2, 0.5, 0.3, 1.2)
        assertTrue(largo > corto)
        assertTrue(largo <= 1.2)
        assertTrue(corto >= 0.3)
    }

    @Test
    fun `el detector dispara en el flanco y respeta el minimo entre pasos`() {
        val detector = StepDetector()
        detector.reset()

        assertNull(detector.process(0.2, 0.0))
        assertNotNull(detector.process(3.0, 0.1), "debe detectar el paso")
        assertNull(detector.process(3.0, 0.15), "no debe redisparar en el mismo pico")
        assertNull(detector.process(0.1, 0.2), "baja de LOW, vuelve a idle")
        assertNull(detector.process(3.0, 0.3), "no debe redisparar antes de minInterval")
        assertNotNull(detector.process(3.0, 0.9), "segundo paso valido")
        assertEquals(2, detector.stepCount)
    }

    @Test
    fun `la ventana vacia no revienta el modelo de Weinberg`() {
        // TYPE_STEP_DETECTOR puede reportar un paso antes de que haya llegado
        // ninguna muestra del acelerometro lineal.
        val detector = StepDetector()
        detector.reset()
        val paso = detector.lengthForExternalStep(1.0)
        assertTrue(paso.length >= 0.3 && paso.length <= 1.2, "dio ${paso.length}")
    }

    // ---------- LevelDetector ----------

    @Test
    fun `el nivel exige desnivel sostenido`() {
        val detector = LevelDetector()
        detector.resetReference()
        detector.process(0.0, 0.0)

        var evento: LevelDetector.LevelEvent? = null
        var t = 0.2
        while (t <= 1.0) {
            evento = evento ?: detector.process(3.0, t)
            t += 0.2
        }
        assertNull(evento, "no debe emitir antes de sostenerse 1.5 s")

        while (t <= 2.6) {
            evento = evento ?: detector.process(3.0, t)
            t += 0.2
        }
        assertNotNull(evento, "debe emitir tras sostenerse")
        assertEquals(LevelDetector.Direction.SUBIDA, evento.direction)
    }

    @Test
    fun `el nivel descarta ruido por debajo del umbral`() {
        val detector = LevelDetector()
        detector.resetReference()
        detector.process(0.0, 0.0)

        var evento: LevelDetector.LevelEvent? = null
        var t = 0.2
        while (t <= 6.0) {
            // 0.5 m, muy por debajo del umbral de 2 m, aunque dure mucho.
            evento = evento ?: detector.process(0.5, t)
            t += 0.2
        }
        assertNull(evento, "un cambio menor al umbral nunca debe generar evento")
    }

    @Test
    fun `el nivel detecta bajada`() {
        val detector = LevelDetector()
        detector.resetReference()
        detector.process(0.0, 0.0)

        var evento: LevelDetector.LevelEvent? = null
        var t = 0.2
        while (t <= 4.0) {
            evento = evento ?: detector.process(-3.5, t)
            t += 0.2
        }
        assertNotNull(evento)
        assertEquals(LevelDetector.Direction.BAJADA, evento.direction)
    }

    // ---------- PointMatcher (filtro de movimiento) ----------

    @Test
    fun `ignora Z salvo salto grande de nivel`() {
        val puertaUno = Posicion(56.0, 45.0, 34.0)
        val puntos = listOf(puertaUno)
        val tol = PointMatcher.Tolerancias(xy = 1.5, z = 2.0)

        assertNotNull(
            PointMatcher.encontrarCercano(Posicion(56.3, 45.4, 35.5), puntos, tol),
            "debe emparejar aunque la altura varie 1.5 m",
        )
        assertNull(
            PointMatcher.encontrarCercano(Posicion(56.3, 45.4, 37.0), puntos, tol),
            "3 m de diferencia es otro piso, no el mismo punto",
        )
        assertNull(
            PointMatcher.encontrarCercano(Posicion(60.0, 50.0, 34.0), puntos, tol),
            "no debe emparejar si XY esta lejos aunque Z coincida",
        )
    }

    @Test
    fun `devuelve el mas cercano entre varios candidatos`() {
        val puntos = listOf(Posicion(10.0, 10.0, 0.0), Posicion(11.2, 10.2, 0.0))
        val match = PointMatcher.encontrarCercano(
            Posicion(10.0, 10.0, 0.0), puntos, PointMatcher.Tolerancias(xy = 3.0, z = 2.0),
        )
        assertEquals(puntos[0], match?.punto)
    }

    @Test
    fun `masCercano siempre devuelve algo si hay puntos`() {
        val puntos = listOf(Posicion(1000.0, 1000.0, 0.0))
        assertNotNull(PointMatcher.masCercano(Posicion.ORIGEN, puntos))
        assertNull(PointMatcher.masCercano(Posicion.ORIGEN, emptyList<Posicion>()))
    }

    // ---------- PDR ----------

    @Test
    fun `pasos al este avanzan en X y al norte en Y`() {
        val pdr = PdrTracker()
        pdr.fijarOrigen()
        repeat(5) { pdr.aplicarPaso(0.7, 90.0) } // 90 grados = este
        assertEquals(3.5, pdr.posicion.x, 1e-6)
        assertEquals(0.0, pdr.posicion.y, 1e-6)

        val pdr2 = PdrTracker()
        pdr2.fijarOrigen()
        pdr2.aplicarPaso(1.0, 0.0) // norte
        assertEquals(0.0, pdr2.posicion.x, 1e-6)
        assertEquals(1.0, pdr2.posicion.y, 1e-6)
    }

    @Test
    fun `sin origen fijado el PDR no acumula nada`() {
        val pdr = PdrTracker()
        pdr.aplicarPaso(1.0, 90.0)
        pdr.aplicarCambioNivel(3.0)
        assertEquals(Posicion.ORIGEN, pdr.posicion)
    }

    @Test
    fun `anclar corrige las tres coordenadas`() {
        val pdr = PdrTracker()
        pdr.fijarOrigen()
        repeat(10) { pdr.aplicarPaso(0.8, 90.0) } // deriva hacia el este

        // La altura se corrige tambien cuando la diferencia es pequena: es
        // justamente la deriva barometrica lenta la que hay que quitar, y el
        // anclaje es la unica ocasion en que se conoce la altura verdadera.
        pdr.anclarA(Posicion(5.0, 0.0, 0.5), toleranciaZ = 2.0)
        assertEquals(5.0, pdr.posicion.x, 1e-6)
        assertEquals(0.5, pdr.posicion.z, 1e-6, "debe corregir tambien la deriva pequena")
        assertEquals(0, pdr.nivel, "medio metro no es un cambio de piso")

        // Desnivel grande: ademas de la altura, se anota el cambio de piso.
        pdr.anclarA(Posicion(5.0, 0.0, 4.0), toleranciaZ = 2.0)
        assertEquals(4.0, pdr.posicion.z, 1e-6)
        assertEquals(1, pdr.nivel, "3.5 m de salto es un piso")
    }

    @Test
    fun `la altura continua sustituye, no acumula`() {
        val pdr = PdrTracker()
        pdr.fijarOrigen()
        pdr.actualizarAltura(1.2)
        pdr.actualizarAltura(2.4)
        assertEquals(2.4, pdr.posicion.z, 1e-9, "el filtro ya entrega la altura acumulada")
        assertEquals(0, pdr.nivel, "la altura continua por si sola no cuenta pisos")
    }

    @Test
    fun `el respaldo sin barometro si acumula saltos y cuenta pisos`() {
        val pdr = PdrTracker()
        pdr.fijarOrigen()
        pdr.aplicarCambioNivel(3.1)
        pdr.aplicarCambioNivel(3.0)
        assertEquals(6.1, pdr.posicion.z, 1e-9)
        assertEquals(2, pdr.nivel)
        pdr.aplicarCambioNivel(-3.0)
        assertEquals(1, pdr.nivel, "bajar descuenta")
    }
}
