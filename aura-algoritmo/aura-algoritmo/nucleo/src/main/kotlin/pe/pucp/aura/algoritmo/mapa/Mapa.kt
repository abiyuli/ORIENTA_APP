package pe.pucp.aura.algoritmo.mapa

import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import pe.pucp.aura.algoritmo.comun.Posicionado
import java.util.UUID

/**
 * Modelo del grafo indoor.
 *
 * El esquema JSON es **exactamente el mismo** que producen la versión web y la
 * versión iOS de esta herramienta, para que el aplicativo real pueda leer los
 * mapas con el mismo lector, vengan del teléfono que vengan.
 */

@Serializable
enum class TipoPunto {
    @SerialName("origen") ORIGEN,
    @SerialName("entrada") ENTRADA,
    @SerialName("servicio") SERVICIO,
    @SerialName("referencia") REFERENCIA,
    @SerialName("destino") DESTINO;

    val etiqueta: String
        get() = when (this) {
            ORIGEN -> "Origen"
            ENTRADA -> "Entrada / acceso"
            SERVICIO -> "Servicio (baño, informes)"
            REFERENCIA -> "Punto de referencia"
            DESTINO -> "Destino común"
        }
}

@Serializable
data class CoordenadaGPS(
    val lat: Double? = null,
    val lng: Double? = null,
    @SerialName("accuracy_m") val accuracyM: Double? = null,
) {
    val tieneFix: Boolean get() = lat != null && lng != null

    companion object {
        val VACIA = CoordenadaGPS()
    }
}

@Serializable
data class Punto(
    val id: String = nuevoId("pt"),
    val nombre: String,
    val tipo: TipoPunto,
    override val x: Double,
    override val y: Double,
    override val z: Double,
    /** Número de piso/nivel, 0 = el del origen. */
    val nivel: Int = 0,
    val createdAt: String = ahoraIso(),
) : Posicionado

@Serializable
data class Conexion(
    val id: String = nuevoId("cx"),
    val puntoAId: String,
    val puntoBId: String,
    /** Distancia caminable en metros (peso de la arista para Dijkstra). */
    val distancia: Double,
    val createdAt: String = ahoraIso(),
    /**
     * Ancho caminable del tramo. (m) Opcional: los mapas que no lo traen usan
     * el ancho por defecto del corredor (2 m). Lo llena `preparar_mapa.py`.
     * Si falta no se escribe al exportar, así el esquema de siempre no cambia.
     */
    @OptIn(ExperimentalSerializationApi::class)
    @EncodeDefault(EncodeDefault.Mode.NEVER)
    val ancho: Double? = null,
)

@Serializable
data class Zona(
    val id: String = nuevoId("zn"),
    val nombre: String,
    /** Referencia GPS del (0,0,0) de la zona, si se pudo capturar. */
    val origen: CoordenadaGPS = CoordenadaGPS.VACIA,
    val puntos: List<Punto> = emptyList(),
    val conexiones: List<Conexion> = emptyList(),
    val createdAt: String = ahoraIso(),
) {
    fun punto(id: String): Punto? = puntos.firstOrNull { it.id == id }
}

@Serializable
data class Centro(
    val id: String = nuevoId("ct"),
    val nombre: String,
    @SerialName("geolocalizacion_outdoor")
    val geolocalizacionOutdoor: CoordenadaGPS = CoordenadaGPS.VACIA,
    val zonas: List<Zona> = emptyList(),
    val createdAt: String = ahoraIso(),
)

/** Raíz del archivo exportado. */
@Serializable
data class Mapa(
    val generado: String = ahoraIso(),
    val proyecto: String = "AURA — geolocalización outdoor + indoor",
    val centros: List<Centro> = emptyList(),
) {
    val totalZonas: Int get() = centros.sumOf { it.zonas.size }
    val totalPuntos: Int get() = centros.sumOf { c -> c.zonas.sumOf { it.puntos.size } }
    val totalConexiones: Int get() = centros.sumOf { c -> c.zonas.sumOf { it.conexiones.size } }

    companion object {
        val json = Json {
            prettyPrint = true
            ignoreUnknownKeys = true
            // Los campos nulos se emiten para que el esquema sea explícito.
            explicitNulls = true
            encodeDefaults = true
        }

        fun desdeJson(texto: String): Mapa = json.decodeFromString(texto)
    }

    fun aJson(): String = json.encodeToString(serializer(), this)
}

internal fun nuevoId(prefijo: String): String =
    prefijo + "_" + UUID.randomUUID().toString().replace("-", "").take(12)

internal fun ahoraIso(): String = java.time.Instant.now().toString()
