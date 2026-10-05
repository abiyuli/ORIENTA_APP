package pe.pucp.aura.algoritmo

import pe.pucp.aura.algoritmo.comun.AngleMath
import pe.pucp.aura.algoritmo.comun.Vector3
import pe.pucp.aura.algoritmo.indoor.CalibradorZancada
import pe.pucp.aura.algoritmo.indoor.HeadingFusion
import pe.pucp.aura.algoritmo.indoor.MotorInercial
import pe.pucp.aura.algoritmo.indoor.PerturbacionMagnetica
import pe.pucp.aura.algoritmo.indoor.SesgoGiroscopio
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.sin
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * Pruebas de las mejoras de precisión en X e Y.
 *
 * Las orientaciones se construyen con geometría explícita: se expresan los ejes
 * del teléfono en el mundo (este, norte, arriba) y se proyectan sobre ellos la
 * gravedad, el campo magnético y la velocidad angular. Así se compara contra la
 * verdad física y no contra lo que devuelve el propio código.
 */
class PrecisionXYTest {

    // ---------- Geometría de prueba ----------

    /** Ejes x, y, z del teléfono en coordenadas del mundo (este, norte, arriba). */
    private class Ejes(val x: Vector3, val y: Vector3, val z: Vector3) {
        fun enDispositivo(v: Vector3) = Vector3(v.dot(x), v.dot(y), v.dot(z))
    }

    /**
     * Teléfono en vertical (retrato), mirando hacia [azimut], inclinado
     * [inclinacion] grados desde plano (0) hasta vertical frente a la cara (90).
     */
    private fun ejes(azimut: Double, inclinacion: Double): Ejes {
        val psi = Math.toRadians(azimut)
        val beta = Math.toRadians(inclinacion)
        val adelante = Vector3(sin(psi), cos(psi), 0.0)
        val arriba = Vector3(0.0, 0.0, 1.0)
        val y = comb(adelante, cos(beta), arriba, sin(beta))
        val z = comb(arriba, cos(beta), adelante, -sin(beta))
        return Ejes(y.cross(z), y, z)
    }

    private fun comb(a: Vector3, ka: Double, b: Vector3, kb: Double) =
        Vector3(a.x * ka + b.x * kb, a.y * ka + b.y * kb, a.z * ka + b.z * kb)

    /** Gravedad como la da Android: apuntando hacia arriba. */
    private val gravedadMundo = Vector3(0.0, 0.0, 9.81)

    /** Campo en Lima: ~25 µT, casi horizontal (cerca del ecuador magnético). */
    private val campoLima = Vector3(0.0, 24.5, -2.0)

    /** Campo con inclinación fuerte, para exigir de verdad la compensación. */
    private val campoInclinado = Vector3(0.0, 20.0, -40.0)

    // ---------- Compás ----------

    @Test
    fun `el compas da el rumbo real en los ejes de Android`() {
        for (campo in listOf(campoLima, campoInclinado)) {
            for (azimut in listOf(0.0, 37.0, 90.0, 180.0, 270.0, 315.0)) {
                for (inclinacion in listOf(0.0, 30.0, 60.0, 85.0, 90.0)) {
                    val e = ejes(azimut, inclinacion)
                    val rumbo = HeadingFusion.gestureSolution(e.enDispositivo(gravedadMundo), e.enDispositivo(campo))
                    val error = abs(AngleMath.difference(azimut, rumbo))
                    assertTrue(
                        error < 0.5,
                        "azimut $azimut, inclinación $inclinacion°, campo $campo: dio $rumbo",
                    )
                }
            }
        }
    }

    @Test
    fun `girar a la derecha aumenta el rumbo, no lo disminuye`() {
        // La versión anterior estaba espejada: al norte daba 270°, al este 180°.
        val norte = ejes(0.0, 0.0)
        val este = ejes(90.0, 0.0)
        val rNorte = HeadingFusion.gestureSolution(norte.enDispositivo(gravedadMundo), norte.enDispositivo(campoLima))
        val rEste = HeadingFusion.gestureSolution(este.enDispositivo(gravedadMundo), este.enDispositivo(campoLima))
        assertEquals(0.0, rNorte, 0.5)
        assertEquals(90.0, rEste, 0.5)
    }

    // ---------- Giroscopio ----------

    @Test
    fun `la guinada se mide sobre la vertical real, no sobre el eje z del telefono`() {
        // Giro horario de 30 °/s: velocidad angular (0, 0, −30°/s) en el mundo.
        val omegaMundo = Vector3(0.0, 0.0, -Math.toRadians(30.0))
        for (inclinacion in listOf(0.0, 45.0, 70.0, 90.0)) {
            val e = ejes(123.0, inclinacion)
            val tasa = HeadingFusion.tasaDeGuinada(e.enDispositivo(omegaMundo), e.enDispositivo(gravedadMundo))
            assertEquals(30.0, tasa, 0.01, "inclinación $inclinacion°")
        }

        // Lo que medía la versión anterior (−ω_z del dispositivo) a 45°:
        val e = ejes(123.0, 45.0)
        val anterior = -Math.toDegrees(e.enDispositivo(omegaMundo).z)
        assertEquals(21.2, anterior, 0.1, "un giro de 90° se registraba como 64°")
    }

    // ---------- Filtro complementario ----------

    @Test
    fun `el compas lleva el peso pequeño del complementario`() {
        val fusion = HeadingFusion()
        fusion.reset(0.0)
        fusion.updateGestureSolution(40.0)
        fusion.correct(0.0, 0.0, false)
        fusion.correct(0.2, 0.0, false)
        // Antes: 0.8 del PI sobre el ángulo + 0.83 del complementario = 97 %
        // del error borrado de golpe; el rumbo ERA el compás crudo.
        assertTrue(fusion.heading > 5 && fusion.heading < 15, "una corrección no debe saltar al compás: ${fusion.heading}")
    }

    @Test
    fun `con el campo deformado el compas se ignora y manda el giroscopio`() {
        val fusion = HeadingFusion()
        fusion.reset(0.0)
        fusion.updateGestureSolution(40.0) // un torniquete tuerce el compás 40°
        var t = 0.0
        repeat(10) {
            t += 0.2
            fusion.correct(t, 0.0, magneticDisturbance = false, compassInvalid = true)
        }
        assertEquals(0.0, fusion.heading, 1e-9, "dos segundos de compás deformado no deben mover el rumbo")
        assertTrue(fusion.compassIgnored)
    }

    @Test
    fun `con el magnetometro descalibrado el compas pesa menos`() {
        fun tras(descalibrado: Boolean): Double {
            val f = HeadingFusion()
            f.reset(0.0)
            f.updateGestureSolution(40.0)
            f.correct(0.0, 0.0, descalibrado)
            f.correct(0.2, 0.0, descalibrado)
            return f.heading
        }
        assertTrue(tras(true) < tras(false) * 0.6, "normal ${tras(false)}, descalibrado ${tras(true)}")
    }

    // ---------- Perturbación magnética ----------

    @Test
    fun `detecta el campo deformado por modulo y por inclinacion`() {
        val det = PerturbacionMagnetica()
        val e = ejes(0.0, 20.0)
        val g = e.enDispositivo(gravedadMundo)
        repeat(60) { assertTrue(!det.procesar(e.enDispositivo(campoLima), g), "aprendiendo la referencia") }

        assertTrue(det.procesar(e.enDispositivo(Vector3(0.0, 40.0, -3.0)), g), "40 µT no es el campo terrestre de Lima")
        assertTrue(!det.procesar(e.enDispositivo(campoLima), g), "vuelve a la normalidad")
        // Mismo módulo, pero con 25° de inclinación: una masa de hierro al lado.
        val torcido = Vector3(0.0, 24.6 * cos(Math.toRadians(25.0)), -24.6 * sin(Math.toRadians(25.0)))
        assertTrue(det.procesar(e.enDispositivo(torcido), g), "la inclinación cambió")
    }

    @Test
    fun `reaprende la referencia si todo parece perturbado demasiado tiempo`() {
        val det = PerturbacionMagnetica(PerturbacionMagnetica.Config(muestrasParaReaprender = 100))
        val g = gravedadMundo
        repeat(60) { det.procesar(campoLima, g) }
        val otro = Vector3(0.0, 40.0, -3.0)
        repeat(99) { det.procesar(otro, g) }
        assertTrue(det.perturbado)
        det.procesar(otro, g) // la número 100
        repeat(60) { det.procesar(otro, g) }
        assertTrue(!det.procesar(otro, g), "tras reaprender, el campo nuevo es la referencia")
    }

    // ---------- Sesgo del giroscopio ----------

    @Test
    fun `aprende el sesgo del giroscopio en reposo`() {
        val sesgo = SesgoGiroscopio()
        var t = 0.0
        var salida = 0.0
        repeat(1500) { // 30 s a 50 Hz
            t += 0.02
            salida = sesgo.corregir(0.6, 0.05, 0.02, t)
        }
        assertEquals(0.6, sesgo.sesgo, 0.05)
        assertEquals(0.0, salida, 0.05, "en reposo la guiñada corregida es cero")
    }

    @Test
    fun `no aprende mientras se camina o se gira`() {
        val sesgo = SesgoGiroscopio()
        var t = 0.0
        repeat(1500) {
            t += 0.02
            sesgo.corregir(40.0, 2.5, 0.02, t)
        }
        assertEquals(0.0, sesgo.sesgo, 1e-9)
    }

    // ---------- Motor completo: rumbo estable ----------

    @Test
    fun `el motor mantiene el rumbo con sesgo del giroscopio y un torniquete al lado`() {
        val motor = MotorInercial()
        val e = ejes(90.0, 50.0) // mirando al este, inclinado 50° en la mano
        val g = e.enDispositivo(gravedadMundo)
        val sesgoRad = Math.toRadians(0.5) // 0.5 °/s de sesgo alrededor de la vertical
        val giro = e.enDispositivo(Vector3(0.0, 0.0, sesgoRad))
        var t = 0.0

        fun correr(segundos: Double, campo: Vector3) {
            repeat((segundos / 0.02).toInt()) {
                t += 0.02
                motor.procesarMuestra(
                    MotorInercial.Muestra(t, Vector3.ZERO, g, giro, e.enDispositivo(campo))
                )
            }
        }

        correr(60.0, campoLima)
        assertTrue(abs(AngleMath.difference(90.0, motor.rumboEfectivo)) < 2.0, "tras 60 s: ${motor.rumboEfectivo}")

        // Pasa junto a una estructura metálica: el campo se duplica y gira 50°.
        val deformado = Vector3(35.0, 35.0, -2.0)
        correr(5.0, deformado)
        assertTrue(motor.campoPerturbado)
        assertTrue(
            abs(AngleMath.difference(90.0, motor.rumboEfectivo)) < 3.0,
            "el campo deformado no debe arrastrar el rumbo: ${motor.rumboEfectivo}",
        )
    }

    // ---------- Calibración de zancada ----------

    @Test
    fun `aprende la zancada del usuario en tramos largos y rectos`() {
        // El mapa lo hizo alguien con otra zancada: el PDR mide un 20 % de más.
        val cal = CalibradorZancada()
        repeat(8) {
            repeat(33) { cal.registrarPaso(0.72 * cal.factor, 0.0) } // 33 pasos reales de 0.6 m
            cal.cerrarTramo(19.8)
        }
        assertEquals(0.6 / 0.72, cal.factor, 0.03)
        assertEquals(8, cal.tramosUsados)
    }

    @Test
    fun `ignora los tramos cortos, curvos o absurdos`() {
        val cal = CalibradorZancada()
        repeat(7) { cal.registrarPaso(0.7, 0.0) }
        assertTrue(!cal.cerrarTramo(4.9), "corto")

        repeat(15) { cal.registrarPaso(0.7, 0.0) }
        repeat(15) { cal.registrarPaso(0.7, 90.0) } // dobló una esquina
        assertTrue(!cal.cerrarTramo(14.8), "curvo")

        repeat(30) { cal.registrarPaso(0.7, 0.0) }
        assertTrue(!cal.cerrarTramo(60.0), "el doble de lo andado: anclaje en el punto equivocado")

        assertEquals(1.0, cal.factor, 1e-9)
    }
}
