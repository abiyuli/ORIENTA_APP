package pe.pucp.aura.algoritmo

import pe.pucp.aura.algoritmo.comun.*
import pe.pucp.aura.algoritmo.indoor.*
import pe.pucp.aura.algoritmo.mapa.*
import pe.pucp.aura.algoritmo.outdoor.*
import kotlin.math.abs
import kotlin.random.Random
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Pruebas del eje Z.
 *
 * Los perfiles se simulan a 50 Hz para el acelerómetro y 10 Hz para el
 * barómetro, que es el reparto real en el Galaxy S24, con ruido determinista
 * (semilla fija) para que el resultado no dependa de la corrida.
 *
 *   gradle :fusion:test
 */
class AltitudTest {

    /** Recorre un perfil de altura y devuelve el filtro ya alimentado. */
    private fun simular(
        duracion: Double,
        semilla: Int = 7,
        ruidoBaro: Double = 0.4,
        ruidoAcel: Double = 0.30,
        fusion: AltitudeFusion = AltitudeFusion().also { it.reset() },
        alNivel: ((altitud: Double, t: Double) -> Unit)? = null,
        alturaReal: (Double) -> Double,
    ): AltitudeFusion {
        val rnd = Random(semilla)
        val dt = 0.02
        var t = 0.0
        var i = 0
        while (t <= duracion) {
            fusion.procesarAceleracion((rnd.nextDouble() - 0.5) * 2 * ruidoAcel, t)
            if (i % 5 == 0) {
                val baro = alturaReal(t) + (rnd.nextDouble() - 0.5) * 2 * ruidoBaro
                fusion.procesarBarometro(baro, t)
                alNivel?.invoke(baro, t)
            }
            t += dt
            i++
        }
        return fusion
    }

    @Test
    fun `en terreno llano la altura no deriva`() {
        val fusion = simular(duracion = 60.0) { 0.0 }
        assertTrue(
            abs(fusion.altitud) < 0.25,
            "60 s en llano no deben mover la Z, dio ${fusion.altitud}",
        )
    }

    @Test
    fun `sigue una rampa que el detector de pisos no puede ver`() {
        // Este es el caso que el esquema anterior perdía por completo: un
        // desnivel de 1.2 m (rampa, mezanine, medio tramo de escalera) no llega
        // al umbral de 2 m del evento_nivel, así que la Z se quedaba en cero.
        val detector = LevelDetector().also { it.resetReference() }
        var evento: LevelDetector.LevelEvent? = null

        val fusion = simular(
            duracion = 24.0,
            alNivel = { baro, t -> evento = evento ?: detector.process(baro, t) },
        ) { t ->
            when {
                t < 3.0 -> 0.0
                t < 9.0 -> (t - 3.0) / 6.0 * 1.2
                else -> 1.2
            }
        }

        assertNull(evento, "1.2 m no alcanza el umbral de 2 m: el detector de pisos no lo ve")
        assertEquals(1.2, fusion.altitud, 0.3, "pero la coordenada Z continua sí lo sigue")
    }

    @Test
    fun `sigue un tramo de escalera completo`() {
        val fusion = simular(duracion = 30.0) { t ->
            when {
                t < 3.0 -> 0.0
                t < 13.0 -> (t - 3.0) / 10.0 * 3.8
                else -> 3.8
            }
        }
        assertEquals(3.8, fusion.altitud, 0.4, "dio ${fusion.altitud}")
    }

    @Test
    fun `no se congela en un ascensor, donde la aceleracion es cero`() {
        // Subida a velocidad constante: el acelerómetro no ve nada y declararía
        // "quieto". Si el ZUPT se aplicara ahí, la altura se congelaría en
        // pleno ascenso. El barómetro tiene que desmentirlo.
        val fusion = simular(duracion = 26.0, ruidoAcel = 0.05) { t ->
            when {
                t < 2.0 -> 0.0
                t < 14.0 -> (t - 2.0) * 0.6 // 0.6 m/s, doce segundos, 7.2 m
                else -> 7.2
            }
        }
        assertEquals(7.2, fusion.altitud, 0.5, "dio ${fusion.altitud}")
    }

    @Test
    fun `distingue la quietud real de la del ascensor`() {
        // Con ruido del orden del que entrega la app: SensorService filtra la
        // presión (mediana + media exponencial) antes de pasarla por aquí, así
        // que el filtro nunca ve la señal cruda.
        val parado = simular(duracion = 20.0, ruidoBaro = 0.1, ruidoAcel = 0.10) { 0.0 }
        assertTrue(parado.quieto, "parado y en llano debe declarar quietud")

        // Velocidad constante: el acelerómetro no ve nada, pero no está quieto.
        val ascensor = simular(duracion = 20.0, ruidoBaro = 0.1, ruidoAcel = 0.05) { t ->
            if (t < 2.0) 0.0 else (t - 2.0) * 0.6
        }
        assertTrue(!ascensor.quieto, "subir a velocidad constante no es estar quieto")
    }

    @Test
    fun `el filtro no se vuelve sordo tras mucho tiempo quieto`() {
        // Media hora en llano y luego una subida: si la covarianza hubiera
        // caído a cero, la ganancia de Kalman sería nula y la subida no se
        // vería nunca.
        val fusion = simular(duracion = 300.0) { 0.0 }
        val continuado = simular(duracion = 30.0, semilla = 11, fusion = fusion) { t ->
            if (t < 2.0) 0.0 else minOf(3.0, (t - 2.0) * 0.4)
        }
        assertEquals(3.0, continuado.altitud, 0.5, "dio ${continuado.altitud}")
    }

    @Test
    fun `anclar absorbe la deriva barometrica del barometro`() {
        // El tiempo cambia y la presión con él: la altitud barométrica sube 4 m
        // sin que el usuario se haya movido de sitio.
        val fusion = simular(duracion = 120.0) { t -> t / 120.0 * 4.0 }
        assertTrue(fusion.altitud > 2.0, "la deriva debe haberse colado, dio ${fusion.altitud}")

        // El operador se para sobre un punto conocido a altura 0 y ancla.
        fusion.anclarA(alturaConocida = 0.0, alturaBarometricaActual = 4.0)
        assertEquals(0.0, fusion.altitud, 1e-9)

        // Y las lecturas siguientes, que siguen llegando en la escala vieja, ya
        // no vuelven a arrastrar la altura hacia arriba.
        val despues = simular(duracion = 30.0, semilla = 3, fusion = fusion) { 4.0 }
        assertTrue(
            abs(despues.altitud) < 0.3,
            "tras anclar la Z debe quedarse en cero, dio ${despues.altitud}",
        )
    }

    @Test
    fun `la altura estable es la mediana, no el ultimo valor`() {
        val fusion = AltitudeFusion()
        fusion.reset()
        // Meseta con un pico aislado al final, como el golpe de una puerta.
        var t = 0.0
        repeat(40) {
            fusion.procesarBarometro(2.0, t)
            fusion.procesarAceleracion(0.0, t + 0.01)
            t += 0.05
        }
        val estable = fusion.alturaEstable()
        assertTrue(abs(estable - 2.0) < 0.2, "dio $estable")
    }

    @Test
    fun `sin inicializar el barometro la altura arranca en la primera lectura`() {
        val fusion = AltitudeFusion()
        fusion.reset()
        fusion.procesarBarometro(12.5, 0.0)
        assertEquals(12.5, fusion.altitud, 1e-9, "no debe tardar segundos en llegar desde cero")
    }

    @Test
    fun `un tramo largo genera un solo evento de nivel, no dos`() {
        // Antes, una escalera de 4 m disparaba a los 2 m, re-referenciaba a
        // mitad de subida y volvía a disparar al llegar: dos pisos contados
        // donde sólo había uno.
        val detector = LevelDetector().also { it.resetReference() }
        val eventos = mutableListOf<LevelDetector.LevelEvent>()
        var t = 0.0
        while (t <= 30.0) {
            val altura = when {
                t < 2.0 -> 0.0
                t < 10.0 -> (t - 2.0) / 8.0 * 4.0
                else -> 4.0
            }
            detector.process(altura, t)?.let { eventos.add(it) }
            t += 0.1
        }
        assertEquals(1, eventos.size, "un tramo, un evento: dio ${eventos.map { it.deltaMeters }}")
        assertNotNull(eventos.firstOrNull())
        assertEquals(LevelDetector.Direction.SUBIDA, eventos.first().direction)
    }
}
