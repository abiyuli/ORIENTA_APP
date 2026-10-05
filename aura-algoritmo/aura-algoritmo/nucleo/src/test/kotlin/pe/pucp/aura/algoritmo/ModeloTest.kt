package pe.pucp.aura.algoritmo

import pe.pucp.aura.algoritmo.comun.*
import pe.pucp.aura.algoritmo.indoor.*
import pe.pucp.aura.algoritmo.mapa.*
import pe.pucp.aura.algoritmo.outdoor.*
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class ModeloTest {

    // ---------- Esquema JSON ----------

    @Test
    fun `el JSON usa las mismas claves que las versiones web e iOS`() {
        val zona = Zona(
            nombre = "Planta baja",
            puntos = listOf(Punto(nombre = "Origen", tipo = TipoPunto.ORIGEN, x = 0.0, y = 0.0, z = 0.0)),
        )
        val centro = Centro(
            nombre = "Estación Metropolitano UNI",
            geolocalizacionOutdoor = CoordenadaGPS(-12.02, -77.05, 8.0),
            zonas = listOf(zona),
        )
        val texto = Mapa(centros = listOf(centro)).aJson()

        assertTrue(texto.contains("\"geolocalizacion_outdoor\""), texto)
        assertTrue(texto.contains("\"accuracy_m\""), texto)
        assertTrue(texto.contains("\"centros\""))
        assertTrue(texto.contains("\"conexiones\""))
        // El tipo se serializa en minúsculas, como en las otras versiones.
        assertTrue(texto.contains("\"origen\""), texto)
    }

    @Test
    fun `el esquema exportado no gana ni pierde claves`() {
        // Candado del formato: el aplicativo real, la version web y la de iOS
        // leen este mismo archivo. Mejorar como se calculan los valores es
        // libre; cambiar las claves rompe a los tres lectores, asi que si este
        // test falla hay que actualizar tambien las otras implementaciones.
        val texto = Mapa(
            centros = listOf(
                Centro(
                    nombre = "Estacion",
                    geolocalizacionOutdoor = CoordenadaGPS(-12.0, -77.0, 6.0),
                    zonas = listOf(
                        Zona(
                            nombre = "Anden",
                            puntos = listOf(
                                Punto(nombre = "P", tipo = TipoPunto.ENTRADA, x = 1.0, y = 2.0, z = 3.0, nivel = 1),
                            ),
                            conexiones = listOf(
                                Conexion(puntoAId = "a", puntoBId = "b", distancia = 1.0),
                            ),
                        ),
                    ),
                ),
            ),
        ).aJson()

        val claves = Regex("\"([a-zA-Z_]+)\"\\s*:").findAll(texto).map { it.groupValues[1] }.toSet()
        val esperadas = setOf(
            "generado", "proyecto", "centros",
            "id", "nombre", "geolocalizacion_outdoor", "zonas", "createdAt",
            "lat", "lng", "accuracy_m",
            "origen", "puntos", "conexiones",
            "tipo", "x", "y", "z", "nivel",
            "puntoAId", "puntoBId", "distancia",
        )
        assertEquals(esperadas, claves, "el esquema JSON cambio")
    }

    @Test
    fun `el nivel de piso viaja en el JSON`() {
        val original = Mapa(
            centros = listOf(
                Centro(
                    nombre = "C",
                    zonas = listOf(
                        Zona(
                            nombre = "Z",
                            puntos = listOf(
                                Punto(nombre = "Mezanine", tipo = TipoPunto.REFERENCIA, x = 0.0, y = 0.0, z = 1.4, nivel = 1),
                            ),
                        ),
                    ),
                ),
            ),
        )
        val vuelta = Mapa.desdeJson(original.aJson())
        val punto = vuelta.centros[0].zonas[0].puntos[0]
        assertEquals(1, punto.nivel)
        assertEquals(1.4, punto.z)
    }

    @Test
    fun `el JSON se puede releer tal cual`() {
        val original = Mapa(
            centros = listOf(
                Centro(
                    nombre = "Estación UNI",
                    geolocalizacionOutdoor = CoordenadaGPS(-12.02, -77.05, 8.0),
                    zonas = listOf(
                        Zona(
                            nombre = "Andén",
                            puntos = listOf(
                                Punto(nombre = "Puerta 1", tipo = TipoPunto.ENTRADA, x = 56.0, y = 45.0, z = 34.0),
                            ),
                        ),
                    ),
                ),
            ),
        )
        val vuelta = Mapa.desdeJson(original.aJson())
        assertEquals(original.centros.first().nombre, vuelta.centros.first().nombre)
        assertEquals(1, vuelta.totalPuntos)
        assertEquals(56.0, vuelta.centros[0].zonas[0].puntos[0].x)
        assertEquals(TipoPunto.ENTRADA, vuelta.centros[0].zonas[0].puntos[0].tipo)
    }

    @Test
    fun `un mapa sin GPS se serializa sin romperse`() {
        val mapa = Mapa(centros = listOf(Centro(nombre = "Sin señal")))
        val vuelta = Mapa.desdeJson(mapa.aJson())
        assertEquals(false, vuelta.centros.first().geolocalizacionOutdoor.tieneFix)
    }

    // ---------- El punto encaja con el filtro de movimiento ----------

    @Test
    fun `los puntos del modelo funcionan con el emparejador`() {
        val puerta = Punto(nombre = "Puerta 1", tipo = TipoPunto.ENTRADA, x = 56.0, y = 45.0, z = 34.0)
        val match = PointMatcher.encontrarCercano(
            Posicion(56.3, 45.4, 35.5),
            listOf(puerta),
            PointMatcher.Tolerancias(xy = 1.5, z = 2.0),
        )
        assertEquals("Puerta 1", match?.punto?.nombre)
    }

    // ---------- Dijkstra ----------

    @Test
    fun `elige el camino corto y no el atajo caro`() {
        val a = Punto(nombre = "A", tipo = TipoPunto.ORIGEN, x = 0.0, y = 0.0, z = 0.0)
        val b = Punto(nombre = "B", tipo = TipoPunto.REFERENCIA, x = 10.0, y = 0.0, z = 0.0)
        val c = Punto(nombre = "C", tipo = TipoPunto.DESTINO, x = 20.0, y = 0.0, z = 0.0)
        val zona = Zona(
            nombre = "Test",
            puntos = listOf(a, b, c),
            conexiones = listOf(
                Conexion(puntoAId = a.id, puntoBId = b.id, distancia = 10.0),
                Conexion(puntoAId = b.id, puntoBId = c.id, distancia = 10.0),
                Conexion(puntoAId = a.id, puntoBId = c.id, distancia = 50.0),
            ),
        )

        val ruta = Dijkstra.rutaMinima(zona, a.id, c.id)
        assertNotNull(ruta)
        assertEquals(20.0, ruta.distancia, 1e-9)
        assertEquals(listOf("A", "B", "C"), ruta.camino.map { it.nombre })
    }

    @Test
    fun `sin conexiones no hay ruta`() {
        val a = Punto(nombre = "A", tipo = TipoPunto.ORIGEN, x = 0.0, y = 0.0, z = 0.0)
        val b = Punto(nombre = "B", tipo = TipoPunto.DESTINO, x = 5.0, y = 0.0, z = 0.0)
        val zona = Zona(nombre = "Test", puntos = listOf(a, b))
        assertNull(Dijkstra.rutaMinima(zona, a.id, b.id))
    }

    @Test
    fun `un grafo partido en dos no devuelve ruta entre islas`() {
        val a = Punto(nombre = "A", tipo = TipoPunto.ORIGEN, x = 0.0, y = 0.0, z = 0.0)
        val b = Punto(nombre = "B", tipo = TipoPunto.REFERENCIA, x = 5.0, y = 0.0, z = 0.0)
        val c = Punto(nombre = "C", tipo = TipoPunto.REFERENCIA, x = 50.0, y = 0.0, z = 0.0)
        val d = Punto(nombre = "D", tipo = TipoPunto.DESTINO, x = 55.0, y = 0.0, z = 0.0)
        val zona = Zona(
            nombre = "Test",
            puntos = listOf(a, b, c, d),
            conexiones = listOf(
                Conexion(puntoAId = a.id, puntoBId = b.id, distancia = 5.0),
                Conexion(puntoAId = c.id, puntoBId = d.id, distancia = 5.0),
            ),
        )
        assertNull(Dijkstra.rutaMinima(zona, a.id, d.id), "A y D están en componentes separadas")
    }
}
