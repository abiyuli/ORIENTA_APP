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
 * Pruebas del módulo outdoor (PDF "Monitoreo de Trayecto e Interconexión de
 * estaciones").
 *
 *   gradle :fusion:test
 */
class ExteriorTest {

    // Dos estaciones reales del Metropolitano, para tener una distancia
    // comprobable contra un mapa.
    private val estacionUni = doubleArrayOf(-12.0246, -77.0497)
    private val estacionCentral = doubleArrayOf(-12.0621, -77.0365)

    // ---------- Geo ----------

    @Test
    fun `haversine da cero sobre el mismo punto`() {
        assertEquals(0.0, Geo.haversine(-12.02, -77.05, -12.02, -77.05), 1e-9)
    }

    @Test
    fun `haversine mide un grado de latitud como 111 km`() {
        val d = Geo.haversine(0.0, 0.0, 1.0, 0.0)
        assertEquals(111_195.0, d, 200.0, "dio $d")
    }

    @Test
    fun `haversine coincide con la distancia entre dos estaciones`() {
        val d = Geo.haversine(
            estacionUni[0], estacionUni[1],
            estacionCentral[0], estacionCentral[1],
        )
        // ~4.3 km en línea recta entre UNI y Central.
        assertTrue(d in 4_000.0..4_600.0, "dio $d")
    }

    @Test
    fun `ida y vuelta por el plano tangente conserva la coordenada`() {
        val (este, norte) = Geo.aMetros(-12.02, -77.05, -12.0189, -77.0512)
        val (lat, lng) = Geo.aGrados(-12.02, -77.05, este, norte)
        assertEquals(-12.0189, lat, 1e-9)
        assertEquals(-77.0512, lng, 1e-9)
    }

    @Test
    fun `el rumbo al norte es cero y al este noventa`() {
        assertEquals(0.0, Geo.rumboInicial(0.0, 0.0, 1.0, 0.0), 0.5)
        assertEquals(90.0, Geo.rumboInicial(0.0, 0.0, 0.0, 1.0), 0.5)
    }

    @Test
    fun `el muestreo se acelera al acercarse`() {
        assertEquals(10_000L, Geo.intervaloMuestreoMs(5_000.0))
        assertEquals(3_000L, Geo.intervaloMuestreoMs(800.0))
        assertEquals(1_000L, Geo.intervaloMuestreoMs(120.0))
    }

    // ---------- EstimadorCoordenada ----------

    /** Genera fixes alrededor de un punto con ruido determinista. */
    private fun sembrar(
        est: EstimadorCoordenada,
        lat: Double,
        lng: Double,
        n: Int,
        dispersionM: Double,
        precision: Double,
        semilla: Int = 5,
    ) {
        val rnd = Random(semilla)
        repeat(n) { i ->
            val este = (rnd.nextDouble() - 0.5) * 2 * dispersionM
            val norte = (rnd.nextDouble() - 0.5) * 2 * dispersionM
            val (la, ln) = Geo.aGrados(lat, lng, este, norte)
            est.agregar(la, ln, precision, i * 1000L)
        }
    }

    @Test
    fun `promediar acerca la coordenada mas que un fix suelto`() {
        val est = EstimadorCoordenada()
        sembrar(est, -12.0246, -77.0497, n = 60, dispersionM = 12.0, precision = 15.0)

        val e = assertNotNull(est.estimar())
        val error = Geo.haversine(e.lat, e.lng, -12.0246, -77.0497)
        assertTrue(error < 4.0, "el centroide debe caer cerca del real, dio $error m")
    }

    @Test
    fun `descarta los fixes con precision insuficiente`() {
        val est = EstimadorCoordenada()
        assertTrue(est.agregar(-12.0, -77.0, 9.0, 0L))
        assertTrue(!est.agregar(-12.0, -77.0, 400.0, 1L), "un fix de celda no sirve para un nodo")
        assertEquals(1, est.total)
        assertEquals(1, est.rechazadas)
    }

    @Test
    fun `un salto por multitrayecto no arrastra el promedio`() {
        val est = EstimadorCoordenada()
        sembrar(est, -12.0246, -77.0497, n = 40, dispersionM = 5.0, precision = 8.0)
        // Rebote contra una fachada: 45 m de golpe, con precisión declarada
        // igual de buena, que es justo lo que hace peligroso al multitrayecto.
        val (la, ln) = Geo.aGrados(-12.0246, -77.0497, 45.0, 45.0)
        est.agregar(la, ln, 8.0, 99_000L)

        val e = assertNotNull(est.estimar())
        val error = Geo.haversine(e.lat, e.lng, -12.0246, -77.0497)
        assertTrue(e.descartadas >= 1, "debe reconocerlo como atípico")
        assertTrue(error < 4.0, "el atípico no debe mover el centroide, dio $error m")
    }

    @Test
    fun `la precision reportada no promete mas de lo que el receptor da`() {
        val est = EstimadorCoordenada()
        // Mil lecturas idénticas: la dispersión es cero, y el error estándar
        // también. Reportar "±0 m" sería mentira — los errores del GNSS están
        // correlacionados y no se promedian.
        repeat(100) { est.agregar(-12.0246, -77.0497, 10.0, it * 1000L) }
        val e = assertNotNull(est.estimar())
        assertTrue(e.precisionM >= 5.0, "no debe prometer mejor que media precisión, dio ${e.precisionM}")
    }

    @Test
    fun `sin lecturas no hay estimacion`() {
        assertNull(EstimadorCoordenada().estimar())
        assertTrue(!EstimadorCoordenada().suficiente())
    }

    @Test
    fun `suficiente exige muestras y precision`() {
        val est = EstimadorCoordenada()
        sembrar(est, -12.0246, -77.0497, n = 3, dispersionM = 2.0, precision = 6.0)
        assertTrue(!est.suficiente(), "tres lecturas no bastan")
        sembrar(est, -12.0246, -77.0497, n = 30, dispersionM = 2.0, precision = 6.0, semilla = 9)
        assertTrue(est.suficiente())
    }

    // ---------- MonitorTrayecto ----------

    private fun monitor(): MonitorTrayecto = MonitorTrayecto().also {
        it.fijarDestino("Estación UNI", estacionUni[0], estacionUni[1])
    }

    /** Coordenada a `metros` al sur de la estación UNI. */
    private fun aDistancia(metros: Double): Pair<Double, Double> =
        Geo.aGrados(estacionUni[0], estacionUni[1], 0.0, -metros)

    @Test
    fun `avisa de pre-arribo a 300 metros y de llegada a 50`() {
        val m = monitor()

        var (lat, lng) = aDistancia(1_200.0)
        assertNull(m.actualizar(lat, lng, 10.0), "todavía en tránsito")
        assertEquals(MonitorTrayecto.Estado.EN_TRANSITO, m.estado)
        assertEquals(10_000L, m.intervaloMs, "lejos, muestreo espaciado")

        aDistancia(250.0).let { lat = it.first; lng = it.second }
        val pre = assertNotNull(m.actualizar(lat, lng, 10.0))
        assertEquals(MonitorTrayecto.TipoAlerta.PRE_ARRIBO, pre.tipo)
        assertEquals("Próxima parada: Estación UNI", pre.mensaje)
        assertEquals(1_000L, m.intervaloMs, "cerca, muestreo continuo")

        aDistancia(200.0).let { lat = it.first; lng = it.second }
        assertNull(m.actualizar(lat, lng, 10.0), "no debe repetir el aviso")

        aDistancia(30.0).let { lat = it.first; lng = it.second }
        val fin = assertNotNull(m.actualizar(lat, lng, 10.0))
        assertEquals(MonitorTrayecto.TipoAlerta.LLEGADA, fin.tipo)
        assertTrue(fin.mensaje.startsWith("Ha llegado a Estación UNI"), fin.mensaje)
        assertEquals(MonitorTrayecto.Estado.LLEGADA, m.estado)

        aDistancia(10.0).let { lat = it.first; lng = it.second }
        assertNull(m.actualizar(lat, lng, 10.0), "el trayecto ya se cerró")
    }

    @Test
    fun `un fix malo no dispara la alerta de desembarque`() {
        val m = monitor()
        val (lat, lng) = aDistancia(20.0)
        // ±300 m: con esa incertidumbre no se puede afirmar que se está en el
        // andén, y hacer bajar al usuario donde no es sería peor que callarse.
        assertNull(m.actualizar(lat, lng, 300.0))
        assertEquals(MonitorTrayecto.Estado.EN_TRANSITO, m.estado)
        assertEquals(1, m.lecturasIgnoradas)

        // Con un fix bueno en el mismo sitio sí avisa.
        assertNotNull(m.actualizar(lat, lng, 12.0))
        assertEquals(MonitorTrayecto.Estado.LLEGADA, m.estado)
    }

    @Test
    fun `un fix mediocre permite el pre-arribo pero no la llegada`() {
        val m = monitor()
        val (lat, lng) = aDistancia(40.0)
        // ±70 m resuelve los 300 m del perímetro, pero no los 50 m del andén.
        val alerta = assertNotNull(m.actualizar(lat, lng, 70.0))
        assertEquals(MonitorTrayecto.TipoAlerta.PRE_ARRIBO, alerta.tipo)
        assertEquals(MonitorTrayecto.Estado.PRE_ARRIBO, m.estado)
    }

    @Test
    fun `el ruido en el borde de los 300 metros no repite el aviso`() {
        val m = monitor()
        val rnd = Random(21)
        var alertas = 0
        repeat(80) {
            val d = 300.0 + (rnd.nextDouble() - 0.5) * 30.0
            val (lat, lng) = aDistancia(d)
            if (m.actualizar(lat, lng, 8.0) != null) alertas++
        }
        assertEquals(1, alertas, "una sola alerta pese al ruido en el umbral")
    }

    @Test
    fun `si el bus pasa de largo el monitor se rearma`() {
        val m = monitor()
        var (lat, lng) = aDistancia(200.0)
        assertNotNull(m.actualizar(lat, lng, 8.0))

        // Se pasó la estación y se aleja más allá del perímetro y la histéresis.
        aDistancia(600.0).let { lat = it.first; lng = it.second }
        assertNull(m.actualizar(lat, lng, 8.0))
        assertEquals(MonitorTrayecto.Estado.EN_TRANSITO, m.estado)

        // Al volver a acercarse vuelve a avisar.
        aDistancia(180.0).let { lat = it.first; lng = it.second }
        assertNotNull(m.actualizar(lat, lng, 8.0))
    }

    @Test
    fun `sin destino no hace nada`() {
        val m = MonitorTrayecto()
        assertNull(m.actualizar(-12.0, -77.0, 5.0))
        assertEquals(MonitorTrayecto.Estado.SIN_DESTINO, m.estado)
    }

    @Test
    fun `la distancia y el rumbo quedan disponibles para la pantalla`() {
        val m = monitor()
        val (lat, lng) = aDistancia(500.0)
        m.actualizar(lat, lng, 8.0)
        assertEquals(500.0, m.distanciaM, 2.0)
        assertTrue(abs(m.rumboM) < 2.0 || abs(m.rumboM - 360.0) < 2.0, "al norte, dio ${m.rumboM}")
    }
}
