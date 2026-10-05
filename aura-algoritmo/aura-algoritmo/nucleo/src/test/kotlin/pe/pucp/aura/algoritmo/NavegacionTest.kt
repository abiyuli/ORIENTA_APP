package pe.pucp.aura.algoritmo

import pe.pucp.aura.algoritmo.comun.Vector3
import pe.pucp.aura.algoritmo.indoor.MotorInercial
import pe.pucp.aura.algoritmo.navegacion.EstadoAura
import pe.pucp.aura.algoritmo.navegacion.EventoAura
import pe.pucp.aura.algoritmo.navegacion.JsonContrato
import pe.pucp.aura.algoritmo.navegacion.ModoAura
import pe.pucp.aura.algoritmo.navegacion.NavegadorIndoor
import pe.pucp.aura.algoritmo.navegacion.SolicitudRuta
import pe.pucp.aura.algoritmo.ruta.PlanificadorRuta
import pe.pucp.aura.algoritmo.ruta.TipoIndicacion
import java.io.File
import kotlin.math.hypot
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertTrue

/**
 * Prueba de punta a punta: muestras de sensores → motor inercial → navegador →
 * eventos para el frontend, sobre el mapa de ejemplo.
 *
 * Para controlar el rumbo y la zancada sin sintetizar giroscopio y magnetómetro
 * se usan el rumbo del sistema (FuenteRumbo.SISTEMA) y el detector de pasos por
 * hardware; el pipeline de rumbo propio tiene sus pruebas en PrecisionXYTest.
 */
class NavegacionTest {

    private val json = File("../ejemplos/aura_mapas_ejemplo.json").readText()

    /** Simula a una persona caminando: cada paso es una pisada del detector por hardware. */
    private class Caminante(val motor: MotorInercial, val amplitud: Double = 4.0) {
        var t = 0.0

        /** Un paso con el teléfono apuntando a [rumbo]. Weinberg: 0.5·4^¼ ≈ 0.707 m. */
        fun paso(rumbo: Double) {
            muestra(rumbo, amplitud)
            muestra(rumbo, 0.0)
            t += 0.5
            motor.procesarPasoHardware(t)
        }

        fun pasos(n: Int, rumbo: Double) = repeat(n) { paso(rumbo) }

        private fun muestra(rumbo: Double, aceleracion: Double) {
            t += 0.02
            motor.procesarMuestra(
                MotorInercial.Muestra(
                    timestamp = t,
                    // Aceleración hacia delante: no genera desnivel.
                    aceleracionLineal = Vector3(0.0, aceleracion, 0.0),
                    gravedad = Vector3(0.0, 0.0, 9.81),
                    giroscopio = Vector3.ZERO,
                    campoMagnetico = null,
                    rumboSistema = rumbo,
                )
            )
        }
    }

    private fun navegador(weinbergK: Double = 0.5): Pair<NavegadorIndoor, MutableList<EventoAura>> {
        val motor = MotorInercial(
            MotorInercial.Config(
                fuenteRumbo = MotorInercial.FuenteRumbo.SISTEMA,
                usarPasosDeHardware = true,
                weinbergK = weinbergK,
            )
        )
        val nav = NavegadorIndoor(motor)
        val eventos = mutableListOf<EventoAura>()
        nav.alEvento = { eventos += it }
        nav.cargarMapaJson(json)
        assertTrue(nav.seleccionarZona("ct_uni", "zn_ingreso"))
        return nav to eventos
    }

    @Test
    fun `de la entrada a los banos, caminando`() {
        val (nav, eventos) = navegador()
        assertTrue(nav.iniciarEn("pt_entrada"))
        assertIs<PlanificadorRuta.Resultado.Ok>(nav.navegarA("pt_banos"))
        assertIs<EventoAura.RutaIniciada>(eventos.first())

        val c = Caminante(nav.motor)
        c.pasos(28, 0.0)   // ~20 m al norte
        c.pasos(14, 90.0)  // ~10 m al este
        c.pasos(12, 0.0)   // ~8 m al norte

        val avisos = eventos.filterIsInstance<EventoAura.Aviso>().map { it.indicacion.tipo }
        assertEquals(listOf(TipoIndicacion.GIRO_DERECHA, TipoIndicacion.GIRO_IZQUIERDA), avisos)
        assertTrue(eventos.any { it is EventoAura.Llegada }, "debe llegar: $eventos")
        assertTrue(eventos.none { it is EventoAura.Desvio })

        val estado = nav.estado()
        assertTrue(estado.llegada)
        assertEquals("Baños", estado.puntoCercano?.nombre)
    }

    @Test
    fun `sube al anden aunque el cambio de piso no se haya registrado`() {
        // Sin barómetro y sin evento de nivel: el PDR sigue en el piso 0 al
        // llegar arriba. El pasillo del andén (piso 1) tiene que reconocerse
        // igual, sin dar un desvío falso.
        val (nav, eventos) = navegador()
        nav.iniciarEn("pt_entrada")
        nav.navegarA("pt_anden_n")
        val c = Caminante(nav.motor)
        c.pasos(28, 0.0)   // 20 m al norte
        c.pasos(31, 90.0)  // 22 m al este, hasta el pie de la escalera
        c.pasos(29, 0.0)   // sube la escalera hacia el norte y sigue por el andén

        assertTrue(eventos.none { it is EventoAura.Desvio || it is EventoAura.SinRuta }, "sin desvío falso: $eventos")
        assertTrue(eventos.any { it is EventoAura.Llegada }, "debe llegar al andén: $eventos")
        assertEquals(1, nav.motor.pdr.nivel, "el piso se deduce del pasillo en que encaja")
    }

    @Test
    fun `con otra zancada, las esquinas corrigen la posicion y calibran al usuario`() {
        // Este usuario da pasos de 0.707 m, pero con K = 0.575 el PDR le
        // atribuye 0.81 m: un 15 % de más, como pasaría con el K de quien mapeó.
        val (nav, eventos) = navegador(weinbergK = 0.575)
        nav.iniciarEn("pt_entrada")
        nav.navegarA("pt_banos")

        val c = Caminante(nav.motor)
        c.pasos(28, 0.0)                     // 20 m reales al norte
        c.paso(45.0)                         // dobla a la derecha
        c.pasos(13, 90.0)                    // 10 m reales al este
        c.paso(45.0)                         // dobla a la izquierda
        c.pasos(11, 0.0)                     // 8 m reales al norte

        val referencias = eventos.filterIsInstance<EventoAura.ReferenciaReconocida>()
        assertTrue(referencias.isNotEmpty(), "debió reconocer al menos una esquina: $eventos")
        assertTrue(nav.motor.zancada.factor < 0.97, "debe haber empezado a acortar la zancada: ${nav.motor.zancada.factor}")
        assertTrue(eventos.any { it is EventoAura.Llegada }, "debe llegar pese al error de zancada")
        assertTrue(eventos.none { it is EventoAura.Desvio })
    }

    @Test
    fun `sin esquinas ni correccion, el mismo error de zancada se acumula`() {
        // Contraste del test anterior: con la realimentación del mapa apagada.
        val (nav, _) = navegador(weinbergK = 0.575)
        nav.config = nav.config.copy(corregirConMapa = false)
        nav.iniciarEn("pt_entrada")
        nav.navegarA("pt_banos")
        val c = Caminante(nav.motor)
        c.pasos(28, 0.0)
        val p = nav.motor.pdr.posicion
        assertTrue(p.y > 22.0, "sin corrección el PDR se pasa de largo: y=${p.y}")
    }

    @Test
    fun `al desviarse recalcula, y si insiste sugiere pedir ayuda`() {
        val (nav, eventos) = navegador()
        nav.iniciarEn("pt_entrada")
        nav.navegarA("pt_banos")
        val c = Caminante(nav.motor)
        c.pasos(6, 0.0)
        // Se va al oeste, lejos de cualquier pasillo, y vuelve varias veces.
        repeat(3) {
            c.pasos(12, 270.0)
            c.pasos(12, 90.0)
        }
        assertTrue(eventos.any { it is EventoAura.Desvio || it is EventoAura.SinRuta }, "debe detectar el desvío: $eventos")
        assertTrue(eventos.any { it is EventoAura.SolicitarAsistencia }, "tras varios desvíos: $eventos")
    }

    @Test
    fun `sin posicion fijada no calcula desde aqui, pero si entre puntos`() {
        val (nav, _) = navegador()
        val desdeAqui = nav.calcularRuta("pt_banos")
        assertEquals(
            PlanificadorRuta.MotivoSinRuta.SIN_POSICION,
            assertIs<PlanificadorRuta.Resultado.Error>(desdeAqui).motivo,
        )
        assertIs<PlanificadorRuta.Resultado.Ok>(nav.calcularRutaEntre("pt_entrada", "pt_banos"))
    }

    @Test
    fun `la plantilla de seleccion del frontend resuelve los cuatro casos`() {
        val (nav, eventos) = navegador()

        // Vista previa entre dos puntos elegidos en la interfaz.
        val previa = nav.resolver(SolicitudRuta("ct_uni", "zn_ingreso", "pt_entrada", "pt_anden_n", navegar = false))
        assertIs<PlanificadorRuta.Resultado.Ok>(previa)
        assertTrue(eventos.isEmpty(), "una vista previa no arranca nada")

        // "Estoy en la entrada, llévame al andén": fija la posición y guía.
        val guiada = nav.resolver(SolicitudRuta("ct_uni", "zn_ingreso", "pt_entrada", "pt_anden_n"))
        assertIs<PlanificadorRuta.Resultado.Ok>(guiada)
        assertTrue(nav.motor.pdr.origenFijado)
        assertIs<EventoAura.RutaIniciada>(eventos.last())

        // Desde donde esté ahora.
        Caminante(nav.motor).pasos(5, 0.0)
        assertIs<PlanificadorRuta.Resultado.Ok>(nav.resolver(SolicitudRuta("ct_uni", "zn_ingreso", destinoId = "pt_banos")))

        // Zona que no existe.
        assertIs<PlanificadorRuta.Resultado.Error>(nav.resolver(SolicitudRuta("ct_uni", "zn_nada", destinoId = "pt_banos")))
    }

    @Test
    fun `confirmar posicion corrige y re-traza la ruta en curso`() {
        val (nav, eventos) = navegador()
        nav.iniciarEn("pt_entrada")
        nav.navegarA("pt_banos")
        Caminante(nav.motor).pasos(10, 20.0) // se tuerce un poco
        nav.confirmarPosicion("pt_boleteria")
        val p = nav.motor.pdr.posicion
        assertEquals(0.0, hypot(p.x - 0.0, p.y - 12.0), 1e-9)
        assertTrue(eventos.count { it is EventoAura.RutaIniciada } >= 2, "la ruta se vuelve a trazar desde el punto confirmado")
    }

    @Test
    fun `sin rumbo conocido la primera indicacion va en puntos cardinales`() {
        val (nav, _) = navegador()
        // Todavía no llegó ninguna muestra: el rumbo vale 0 pero no es "norte".
        val sinRumbo = assertIs<PlanificadorRuta.Resultado.Ok>(nav.calcularRutaEntre("pt_entrada", "pt_banos"))
        assertEquals("Camina 20 metros hacia el norte hasta Torniquetes.", sinRumbo.ruta.indicaciones[0].texto)

        // Con el teléfono mirando al este, la indicación pasa a ser relativa.
        nav.iniciarEn("pt_entrada")
        nav.motor.procesarMuestra(
            MotorInercial.Muestra(1.0, Vector3.ZERO, Vector3(0.0, 0.0, 9.81), Vector3.ZERO, null, rumboSistema = 90.0)
        )
        val conRumbo = assertIs<PlanificadorRuta.Resultado.Ok>(nav.calcularRuta("pt_banos"))
        assertEquals("Gira a tu izquierda (a las 9) y camina 20 metros hasta Torniquetes.", conRumbo.ruta.indicaciones[0].texto)
    }

    @Test
    fun `la siguiente indicacion es la maniobra que viene, aunque ya se haya anunciado`() {
        val (nav, eventos) = navegador()
        nav.iniciarEn("pt_entrada")
        nav.navegarA("pt_anden_n")
        Caminante(nav.motor).pasos(26, 0.0) // ~18.4 m: el giro de los torniquetes está a ~1.6 m
        assertTrue(eventos.any { it is EventoAura.Aviso && it.indicacion.tipo == TipoIndicacion.GIRO_DERECHA }, "ya se anunció")
        val e = nav.estado()
        assertEquals(TipoIndicacion.GIRO_DERECHA, e.siguienteIndicacion?.tipo, "pero sigue siendo lo siguiente")
        assertTrue((e.distanciaASiguienteM ?: 99.0) < 3.0)
    }

    // ---------- Contrato JSON ----------

    @Test
    fun `el estado y los eventos viajan como JSON`() {
        val (nav, eventos) = navegador()
        nav.iniciarEn("pt_entrada")
        nav.navegarA("pt_anden_n")
        Caminante(nav.motor).pasos(10, 0.0)

        val estado = EstadoAura(modo = ModoAura.INTERIOR, sensoresActivos = true, tieneMapa = true, interior = nav.estado())
        val texto = estado.aJson()
        assertTrue(texto.contains("\"siguienteIndicacion\""))
        assertEquals(estado, JsonContrato.decodeFromString(EstadoAura.serializer(), texto))

        for (e in eventos) {
            val j = e.aJson()
            assertTrue(j.contains("\"evento\""), "cada evento lleva su tipo: $j")
            assertTrue(j.contains("\"texto\""))
            assertEquals(e, JsonContrato.decodeFromString(EventoAura.serializer(), j))
        }
    }
}
