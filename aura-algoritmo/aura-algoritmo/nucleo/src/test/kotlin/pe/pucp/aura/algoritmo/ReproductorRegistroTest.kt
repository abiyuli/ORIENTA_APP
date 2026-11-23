package pe.pucp.aura.algoritmo

import org.junit.jupiter.api.Assumptions.assumeTrue
import pe.pucp.aura.algoritmo.comun.Vector3
import pe.pucp.aura.algoritmo.indoor.MotorInercial
import pe.pucp.aura.algoritmo.navegacion.EventoAura
import pe.pucp.aura.algoritmo.navegacion.SolicitudRuta
import pe.pucp.aura.algoritmo.registro.FormatoRegistro
import pe.pucp.aura.algoritmo.registro.FormatoRegistro.Entrada
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Registro de campo (tarea T7).
 *
 *     ./gradlew :nucleo:test --tests '*ReproductorRegistroTest*'
 *
 * Con un registro real del teléfono (la prueba se omite sin la variable):
 *
 *     $env:AURA_REGISTRO="C:\ruta\registro.ndjson"
 *     $env:AURA_REGISTRO_MAPA="..\..\..\datos\mapas-interiores\aura_mapas_limpio.json"   # opcional: si no, por huella
 *     .\gradlew.bat :nucleo:test --tests "*ReproductorRegistroTest*" -i
 *
 * Para regenerar `src/test/resources/registro_ejemplo.ndjson` con el simulador:
 *
 *     $env:AURA_GENERAR_REGISTRO="src\test\resources\registro_ejemplo.ndjson"
 *     .\gradlew.bat :nucleo:test --tests "*ReproductorRegistroTest*genera*"
 */
class ReproductorRegistroTest {

    // ---------- Formato ----------

    @Test
    fun `una muestra va y vuelve sin perder decimales`() {
        val m = MotorInercial.Muestra(
            timestamp = 12.340000000000002,
            aceleracionLineal = Vector3(0.1, -1.0 / 3.0, 2.5e-7),
            gravedad = Vector3(0.0, 0.0, 9.81),
            giroscopio = Vector3(0.0, 0.0, -0.012345678901234567),
            campoMagnetico = null,
            magnetometroNoCalibrado = true,
            rumboSistema = 271.5,
        )
        val linea = FormatoRegistro.muestra(m)
        assertTrue(linea.startsWith("{\"tipo\":\"muestra\",\"t\":12.340000000000002,"), linea)
        assertTrue("\"mag\":null" in linea)
        assertEquals(m, (FormatoRegistro.leer(linea) as Entrada.Muestra).muestra)
    }

    @Test
    fun `cada tipo de linea se lee con sus campos`() {
        val ev = EventoAura.Desvio(4.2, 1, "Te alejaste del camino. Gira a la derecha.")
        val lineas = listOf(
            FormatoRegistro.altitud(1.0, 153.2),
            FormatoRegistro.pasoHardware(1.5),
            FormatoRegistro.marca(2.0, "pt_grmw0xnh5q_44", "puerta real"),
            FormatoRegistro.evento(3.0, ev),
            FormatoRegistro.voz(3.0, 1, "Gira a la derecha.", "dicha"),
            FormatoRegistro.meta("Galaxy A15", "abc", "zn_x", "pt_d", "ana", "mano"),
            FormatoRegistro.accion(4.0, "confirmarPosicionPorLetrero", "puntoId" to "pt_d", "distanciaM" to 4.2),
            FormatoRegistro.accionSolicitarRuta(5.0, SolicitudRuta("ct", "zn", "pt_a", "pt_b")),
            """{"tipo":"algo_nuevo","t":6.0}""",
            "",
        )
        val e = lineas.map { FormatoRegistro.leer(it) }
        assertEquals(Entrada.Altitud(1.0, 153.2), e[0])
        assertEquals(Entrada.PasoHardware(1.5), e[1])
        assertEquals(Entrada.Marca(2.0, "pt_grmw0xnh5q_44", "puerta real"), e[2])
        val evento = e[3] as Entrada.Evento
        assertEquals("desvio", evento.tipoEvento)
        assertEquals(ev, evento.comoEventoAura())
        assertEquals(Entrada.Voz(3.0, 1, "Gira a la derecha.", "dicha"), e[4])
        val meta = e[5] as Entrada.Meta
        assertEquals("abc", meta.texto("mapa")); assertEquals("mano", meta.texto("modoLlevar"))
        val accion = e[6] as Entrada.Accion
        assertEquals("pt_d", accion.texto("puntoId")); assertEquals(4.2, accion.numero("distanciaM"))
        assertEquals("solicitarRuta", (e[7] as Entrada.Accion).nombre)
        assertEquals(Entrada.Otra(6.0, "algo_nuevo"), e[8])
        assertNull(e[9])
        assertFailsWith<IllegalArgumentException> { FormatoRegistro.leer("no es json") }
        assertFailsWith<IllegalArgumentException> { FormatoRegistro.voz(1.0, 1, "x", "inventado") }
    }

    // ---------- Reproducción ----------

    private val ejemplo: List<Entrada> by lazy {
        val texto = javaClass.getResource("/registro_ejemplo.ndjson")?.readText()
            ?: error("falta src/test/resources/registro_ejemplo.ndjson")
        FormatoRegistro.leerTodo(texto)
    }

    @Test
    fun `el registro de ejemplo reproduce los mismos eventos que el simulador`() {
        val mapa = ReproductorRegistro.buscarMapa(ejemplo, ReproductorRegistro.MAPAS_CONOCIDOS)
        assertEquals("aura_mapas_ejemplo.json", mapa.name)
        val r = ReproductorRegistro { CorreccionRumboTest.crearNucleo(CorreccionRumboTest.Variante.TODAS) }
            .reproducir(ejemplo, mapa.readText())
        println(r.informe())
        // Criterio de T7: mismo número de desvíos y de llegadas; aquí, la secuencia completa.
        assertEquals(r.registrados("desvio"), r.reproducidos("desvio"))
        assertEquals(r.registrados("llegada"), r.reproducidos("llegada"))
        assertEquals(r.comparablesRegistrados, r.comparablesReproducidos)
        assertTrue(r.registrados("llegada") >= 1, "el ejemplo debe llegar")
        assertTrue(r.registrados("desvio") >= 1, "el ejemplo debe tener al menos un desvío")
        assertTrue(r.marcas.isNotEmpty(), "el ejemplo trae marcas de verdad de terreno")
        assertTrue(r.marcas.all { it.errorM.isFinite() && it.longitudinalM != null && it.lateralM != null })
        assertTrue(r.metros > 30.0, "metros ${r.metros}")
    }

    @Test
    fun `sin acciones el registro no navega y no inventa eventos`() {
        val soloSensores = ejemplo.filter { it is Entrada.Muestra || it is Entrada.PasoHardware }
        val mapa = ReproductorRegistro.buscarMapa(ejemplo, ReproductorRegistro.MAPAS_CONOCIDOS)
        val r = ReproductorRegistro().reproducir(soloSensores, mapa.readText())
        assertTrue(r.secuenciaReproducida.isEmpty(), "${r.secuenciaReproducida}")
        assertTrue(r.marcas.isEmpty())
    }

    @Test
    fun `reproduce el registro de AURA_REGISTRO`() {
        val ruta = System.getenv("AURA_REGISTRO")
        assumeTrue(!ruta.isNullOrBlank(), "Sin AURA_REGISTRO: se omite.")
        val entradas = FormatoRegistro.leerTodo(File(ruta!!).readText())
        val mapa = ReproductorRegistro.buscarMapa(entradas, ReproductorRegistro.MAPAS_CONOCIDOS)
        val r = ReproductorRegistro().reproducir(entradas, mapa.readText())
        val informe = "Registro $ruta con el mapa ${mapa.path}\n" + r.informe()
        println(informe)
        System.getenv("AURA_SALIDA")?.takeIf { it.isNotBlank() }?.let { File(it).appendText(informe + "\n") }
        // Aceptación de T7: los mismos desvíos y llegadas que vio el teléfono.
        assertEquals(r.registrados("desvio"), r.reproducidos("desvio"), "desvíos")
        assertEquals(r.registrados("llegada"), r.reproducidos("llegada"), "llegadas")
    }

    /**
     * Genera el registro de ejemplo con el simulador de CorreccionRumboTest
     * (mapa de ejemplo, entrada → baños, variante a + b + c, escenario S1): la
     * primera semilla con al menos un desvío y una llegada.
     */
    @Test
    fun `genera el registro de ejemplo con el simulador`() {
        val salida = System.getenv("AURA_GENERAR_REGISTRO")
        assumeTrue(!salida.isNullOrBlank(), "Sin AURA_GENERAR_REGISTRO: se omite.")
        val sim = CorreccionRumboTest()
        for (semilla in 0L until 200L) {
            val lineas = mutableListOf<String>()
            CorreccionRumboTest.registrador = { lineas += it }
            val r = try {
                sim.recorrer(semilla, CorreccionRumboTest.EJEMPLO, CorreccionRumboTest.Escenario.S1, CorreccionRumboTest.Variante.TODAS)
            } finally {
                CorreccionRumboTest.registrador = null
            }
            if (r.llego && r.desvios >= 1) {
                File(salida!!).writeText(lineas.joinToString("\n") + "\n")
                println("semilla $semilla: ${lineas.size} líneas, ${r.desvios} desvíos → $salida")
                return
            }
        }
        error("ninguna semilla con desvío y llegada")
    }

    /**
     * Para la tarea T4 (política de voz en la app): exporta los eventos de la
     * simulación tipo Central, S3, con campo (60 recorridos por defecto), una
     * línea por recorrido: {"semilla":s,"metros":m,"llego":b,"eventos":[EventoAura…]}.
     * La prueba de Node `politicaVozCampo.test.mjs` los pasa por la política.
     *
     *     $env:AURA_EXPORTAR_EVENTOS="..\..\..\integracion_app\js\pruebas\datos\eventos_central_s3_campo.ndjson"
     */
    @Test
    fun `exporta los eventos del recorrido tipo Central para la politica de voz`() {
        val salida = System.getenv("AURA_EXPORTAR_EVENTOS")
        assumeTrue(!salida.isNullOrBlank(), "Sin AURA_EXPORTAR_EVENTOS: se omite.")
        val n = (System.getenv("AURA_RECORRIDOS") ?: "60").toInt()
        val sim = CorreccionRumboTest()
        val texto = StringBuilder()
        for (semilla in 0L until n) {
            val eventos = mutableListOf<String>()
            CorreccionRumboTest.registrador = { linea ->
                (FormatoRegistro.leer(linea) as? Entrada.Evento)?.let { eventos += it.json.toString() }
            }
            val r = try {
                sim.recorrer(semilla, CorreccionRumboTest.CENTRAL, CorreccionRumboTest.Escenario.S3, CorreccionRumboTest.Variante.CAMPO)
            } finally {
                CorreccionRumboTest.registrador = null
            }
            texto.append("{\"semilla\":$semilla,\"metros\":${r.metros},\"llego\":${r.llego},\"eventos\":[${eventos.joinToString(",")}]}\n")
        }
        File(salida!!).apply { parentFile?.mkdirs() }.writeText(texto.toString())
        println("$n recorridos → $salida")
    }
}
