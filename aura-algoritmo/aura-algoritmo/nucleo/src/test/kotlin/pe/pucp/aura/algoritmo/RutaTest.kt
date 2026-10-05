package pe.pucp.aura.algoritmo

import pe.pucp.aura.algoritmo.comun.Posicion
import pe.pucp.aura.algoritmo.mapa.Conexion
import pe.pucp.aura.algoritmo.mapa.Mapa
import pe.pucp.aura.algoritmo.mapa.Punto
import pe.pucp.aura.algoritmo.mapa.TipoPunto
import pe.pucp.aura.algoritmo.mapa.Zona
import pe.pucp.aura.algoritmo.navegacion.JsonContrato
import pe.pucp.aura.algoritmo.ruta.GeneradorIndicaciones
import pe.pucp.aura.algoritmo.ruta.PlanificadorRuta
import pe.pucp.aura.algoritmo.ruta.RutaCalculada
import pe.pucp.aura.algoritmo.ruta.SeguidorRuta
import pe.pucp.aura.algoritmo.ruta.TipoIndicacion
import java.io.File
import kotlin.math.hypot
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Pruebas de ruta, indicaciones y seguimiento sobre el mapa de ejemplo que se
 * entrega en `ejemplos/aura_mapas_ejemplo.json` (así queda probado también).
 *
 *   Planta 0                               Planta 1 (+4.2 m)
 *
 *   Baños (10,28)                          Andén norte (22,40)
 *     |                                      |
 *   Torniquetes (0,20)—Pasillo (10,20)—Pie escalera (22,20) ══► Llegada escalera (22,26)
 *     |                                                          |
 *   Boletería (0,12)                                          Andén sur (22,12)
 *     |
 *   Entrada (0,0)
 */
class RutaTest {

    private val mapa: Mapa = Mapa.desdeJson(File("../ejemplos/aura_mapas_ejemplo.json").readText())
    private val zona: Zona = mapa.centros.first().zonas.first()
    private val planificador = PlanificadorRuta()

    private fun ruta(resultado: PlanificadorRuta.Resultado): RutaCalculada =
        assertIs<PlanificadorRuta.Resultado.Ok>(resultado, "esperaba ruta, dio $resultado").ruta

    // ---------- Entre puntos guardados ----------

    @Test
    fun `de la entrada al anden norte, con escalera`() {
        val r = ruta(planificador.entrePuntos("ct_uni", zona, "pt_entrada", "pt_anden_n"))
        assertEquals(12 + 8 + 10 + 12 + 7.324 + 14.0, r.distanciaTotalM, 1e-6)
        assertEquals(listOf(0, 1), r.pisos)

        assertEquals(
            listOf(
                TipoIndicacion.INICIO,
                TipoIndicacion.GIRO_DERECHA,
                TipoIndicacion.SUBIR,
                TipoIndicacion.SEGUIR_RECTO,
                TipoIndicacion.LLEGADA,
            ),
            r.indicaciones.map { it.tipo },
        )
        val textos = r.indicaciones.map { it.texto }
        assertEquals("Camina 20 metros hacia el norte hasta Torniquetes.", textos[0])
        assertEquals("Gira a la derecha (a las 3) y camina 22 metros hasta Pie de la escalera.", textos[1])
        // El giro se da AL PIE de la escalera, que sube hacia el norte.
        assertEquals("Gira a la izquierda (a las 9) y sube un piso hasta Llegada de la escalera.", textos[2])
        assertEquals("Sigue 14 metros hacia el norte hasta Andén dirección norte.", textos[3])
        assertEquals("Has llegado a Andén dirección norte.", textos[4])
        assertEquals(3, r.indicaciones[1].reloj)
        assertEquals(9, r.indicaciones[2].reloj)
    }

    @Test
    fun `al anden sur hay que dar media vuelta al subir`() {
        val r = ruta(planificador.entrePuntos("ct_uni", zona, "pt_entrada", "pt_anden_s"))
        val penultima = r.indicaciones[r.indicaciones.size - 2]
        assertEquals(TipoIndicacion.MEDIA_VUELTA, penultima.tipo)
        assertEquals(6, penultima.reloj)
    }

    @Test
    fun `a los banos se gira a la derecha y luego a la izquierda`() {
        val r = ruta(planificador.entrePuntos("ct_uni", zona, "pt_entrada", "pt_banos"))
        assertEquals(
            listOf(TipoIndicacion.INICIO, TipoIndicacion.GIRO_DERECHA, TipoIndicacion.GIRO_IZQUIERDA, TipoIndicacion.LLEGADA),
            r.indicaciones.map { it.tipo },
        )
        assertEquals("Gira a la izquierda (a las 9) y camina 8 metros hasta Baños.", r.indicaciones[2].texto)
    }

    @Test
    fun `con el rumbo del usuario la primera indicacion es relativa a el`() {
        // Parado en la entrada mirando al este; la ruta sale hacia el norte.
        val r = ruta(planificador.entrePuntos("ct_uni", zona, "pt_entrada", "pt_banos", rumboUsuario = 90.0))
        assertEquals("Gira a tu izquierda (a las 9) y camina 20 metros hasta Torniquetes.", r.indicaciones[0].texto)
    }

    @Test
    fun `puntos inexistentes, iguales o sin camino dan un error explicado`() {
        assertIs<PlanificadorRuta.Resultado.Error>(planificador.entrePuntos("ct_uni", zona, "pt_entrada", "no_existe"))
        val mismo = planificador.entrePuntos("ct_uni", zona, "pt_banos", "pt_banos")
        assertEquals(PlanificadorRuta.MotivoSinRuta.MISMO_PUNTO, assertIs<PlanificadorRuta.Resultado.Error>(mismo).motivo)

        val aislado = Punto(id = "pt_isla", nombre = "Isla", tipo = TipoPunto.DESTINO, x = 50.0, y = 50.0, z = 0.0)
        val partida = zona.copy(puntos = zona.puntos + aislado)
        val sin = planificador.entrePuntos("ct_uni", partida, "pt_entrada", "pt_isla")
        assertEquals(PlanificadorRuta.MotivoSinRuta.SIN_CAMINO, assertIs<PlanificadorRuta.Resultado.Error>(sin).motivo)
    }

    // ---------- Desde la posición actual ----------

    @Test
    fun `desde la mitad de un pasillo sale hacia el lado que conviene`() {
        val aqui = Posicion(5.0, 20.3, 0.0) // entre Torniquetes y Pasillo central

        val aBanos = ruta(planificador.desdePosicion("ct_uni", zona, aqui, 0, "pt_banos"))
        assertEquals(13.0, aBanos.distanciaTotalM, 1e-6, "5 m al este hasta el pasillo + 8 m")
        assertTrue(aBanos.origen.virtual)
        assertEquals("tu posición", aBanos.origen.nombre)
        assertNull(aBanos.origen.id, "la posición virtual no tiene id del mapa")
        assertEquals("Pasillo central", aBanos.puntos[1].nombre)

        val aEntrada = ruta(planificador.desdePosicion("ct_uni", zona, aqui, 0, "pt_entrada"))
        assertEquals(25.0, aEntrada.distanciaTotalM, 1e-6, "5 m al oeste hasta torniquetes + 20 m")
        assertEquals("Torniquetes", aEntrada.puntos[1].nombre)
    }

    @Test
    fun `lejos de todo pasillo no inventa una ruta`() {
        val r = planificador.desdePosicion("ct_uni", zona, Posicion(80.0, 80.0, 0.0), 0, "pt_banos")
        assertEquals(PlanificadorRuta.MotivoSinRuta.FUERA_DEL_MAPA, assertIs<PlanificadorRuta.Resultado.Error>(r).motivo)
    }

    @Test
    fun `no se engancha al pasillo de otro piso`() {
        // Encima del pasillo de abajo pero en el andén: la XY es casi la misma.
        val enAnden = Posicion(22.0, 21.0, 4.2)
        val e = assertNotNull(planificador.engancharAlGrafo(zona, enAnden, nivel = 1))
        assertEquals(1, e.a.nivel)
        assertEquals(1, e.b.nivel)
    }

    @Test
    fun `sobre un punto guardado sale directamente de el`() {
        val r = ruta(planificador.desdePosicion("ct_uni", zona, Posicion(0.0, 20.05, 0.0), 0, "pt_banos"))
        assertEquals("pt_torniq", r.origen.id)
        assertEquals(18.0, r.distanciaTotalM, 1e-6)
    }

    @Test
    fun `la ruta viaja como JSON y vuelve igual`() {
        val r = ruta(planificador.entrePuntos("ct_uni", zona, "pt_entrada", "pt_anden_n"))
        val texto = JsonContrato.encodeToString(RutaCalculada.serializer(), r)
        assertTrue(texto.contains("\"indicaciones\""))
        assertTrue(texto.contains("\"reloj\""))
        assertEquals(r, JsonContrato.decodeFromString(RutaCalculada.serializer(), texto))
    }

    // ---------- Textos ----------

    @Test
    fun `reloj y distancias en palabras`() {
        assertEquals(12, GeneradorIndicaciones.reloj(0.0))
        assertEquals(3, GeneradorIndicaciones.reloj(90.0))
        assertEquals(9, GeneradorIndicaciones.reloj(-90.0))
        assertEquals(6, GeneradorIndicaciones.reloj(180.0))
        assertEquals(1, GeneradorIndicaciones.reloj(35.0))
        assertEquals("1 metro", GeneradorIndicaciones.metros(0.8))
        assertEquals("14 metros", GeneradorIndicaciones.metros(13.6))
        assertEquals("45 metros", GeneradorIndicaciones.metros(46.0))
        assertEquals("noreste", GeneradorIndicaciones.cardinal(40.0))
    }

    // ---------- Seguimiento en vivo ----------

    /** Recorre la polilínea de la ruta a pasos de [paso] m, con el rumbo de cada tramo. */
    private fun recorrer(
        r: RutaCalculada,
        paso: Double = 0.7,
        alterar: (Posicion) -> Posicion = { it },
        alPaso: (SeguidorRuta.Actualizacion) -> Unit,
    ) {
        val s = SeguidorRuta(r)
        s.iniciar()
        var t = 0.0
        for (tramo in r.tramos) {
            val a = r.puntos[tramo.desde]
            val b = r.puntos[tramo.hacia]
            val largo = hypot(b.x - a.x, b.y - a.y)
            val n = (largo / paso).toInt().coerceAtLeast(1)
            for (k in 1..n) {
                val f = k.toDouble() / n
                val p = alterar(Posicion(a.x + f * (b.x - a.x), a.y + f * (b.y - a.y), a.z + f * (b.z - a.z)))
                val nivel = if (f >= 0.5) b.nivel else a.nivel
                t += 0.6
                alPaso(s.actualizar(p, nivel, tramo.rumboGrados, t))
            }
        }
    }

    @Test
    fun `sigue la ruta, anuncia cada maniobra una vez y llega`() {
        val r = ruta(planificador.entrePuntos("ct_uni", zona, "pt_entrada", "pt_anden_n"))
        val anunciadas = mutableListOf<TipoIndicacion>()
        var desvios = 0
        var llego = false
        recorrer(r) { act ->
            anunciadas += act.avisos.map { it.tipo }
            if (act.desviado) desvios++
            if (act.llegada) llego = true
        }
        assertEquals(
            listOf(TipoIndicacion.GIRO_DERECHA, TipoIndicacion.SUBIR, TipoIndicacion.SEGUIR_RECTO, TipoIndicacion.LLEGADA),
            anunciadas,
            "INICIO se anuncia al arrancar; el resto, en orden y una sola vez",
        )
        assertEquals(0, desvios, "subir la escalera no es desviarse")
        assertTrue(llego)
    }

    @Test
    fun `dentro del corredor propone corregir el error lateral`() {
        val r = ruta(planificador.entrePuntos("ct_uni", zona, "pt_entrada", "pt_torniq"))
        val s = SeguidorRuta(r)
        s.iniciar()
        val act = s.actualizar(Posicion(1.0, 8.0, 0.0), 0, 0.0, 1.0) // 1 m al este del eje
        val (dx, dy) = assertNotNull(act.correccion)
        assertEquals(-0.35, dx, 1e-9)
        assertEquals(0.0, dy, 1e-9)
    }

    @Test
    fun `fuera del corredor no corrige y, si persiste, declara desvio`() {
        val r = ruta(planificador.entrePuntos("ct_uni", zona, "pt_entrada", "pt_torniq"))
        val s = SeguidorRuta(r)
        s.iniciar()
        val nuevos = mutableListOf<Boolean>()
        for (k in 1..6) {
            val act = s.actualizar(Posicion(6.0, 3.0 + k, 0.0), 0, 0.0, k.toDouble())
            assertNull(act.correccion, "a 6 m del eje puede haberse desviado de verdad: no se oculta")
            nuevos += act.nuevoDesvio
        }
        assertEquals(listOf(false, false, false, true, false, false), nuevos, "desvío a la 4.ª y se avisa una sola vez")
        assertTrue(s.desviado)
    }

    @Test
    fun `reconoce la esquina y corrige el error a lo largo del pasillo`() {
        // El usuario da pasos más cortos que los que supone el PDR: cuando llega
        // de verdad a los torniquetes y dobla, el PDR cree que va 3 m más allá.
        val r = ruta(planificador.entrePuntos("ct_uni", zona, "pt_entrada", "pt_pasillo"))
        val s = SeguidorRuta(r)
        s.iniciar()
        var t = 0.0
        var referencia: SeguidorRuta.Referencia? = null

        // 23 m al norte según el PDR (20 m reales).
        var y = 0.0
        while (y < 23.0) {
            y += 0.8
            t += 0.6
            s.actualizar(Posicion(0.0, y, 0.0), 0, 0.0, t)
        }
        // Dobla a la derecha en dos pasos y sigue al este.
        var x = 0.0
        for (rumbo in listOf(45.0, 90.0, 90.0, 90.0, 90.0, 90.0)) {
            x += 0.8
            t += 0.6
            val act = s.actualizar(Posicion(x, y, 0.0), 0, rumbo, t)
            referencia = referencia ?: act.referencia
        }

        val ref = assertNotNull(referencia, "debió reconocer la esquina de los torniquetes")
        assertEquals("Torniquetes", ref.punto.nombre)
        assertTrue(ref.dy < -2.0 && ref.dy > -4.0, "debe devolver ~3 m hacia atrás, dio dy=${ref.dy}")
    }

    @Test
    fun `un giro que no coincide con la ruta no se toma como esquina`() {
        val r = ruta(planificador.entrePuntos("ct_uni", zona, "pt_entrada", "pt_pasillo"))
        val s = SeguidorRuta(r)
        s.iniciar()
        var t = 0.0
        var y = 0.0
        while (y < 20.0) {
            y += 0.8; t += 0.6
            s.actualizar(Posicion(0.0, y, 0.0), 0, 0.0, t)
        }
        // La ruta gira a la DERECHA en los torniquetes; el usuario gira a la izquierda.
        var x = 0.0
        for (rumbo in listOf(315.0, 270.0, 270.0, 270.0, 270.0)) {
            x -= 0.8; t += 0.6
            assertNull(s.actualizar(Posicion(x, y, 0.0), 0, rumbo, t).referencia)
        }
    }

    @Test
    fun `una zona sin conexiones no tiene ruta desde la posicion`() {
        val vacia = Zona(nombre = "Vacía", puntos = zona.puntos, conexiones = emptyList<Conexion>())
        val r = planificador.desdePosicion("ct_uni", vacia, Posicion(0.0, 1.0, 0.0), 0, "pt_banos")
        assertEquals(PlanificadorRuta.MotivoSinRuta.SIN_CAMINO, assertIs<PlanificadorRuta.Resultado.Error>(r).motivo)
    }
}
