package pe.pucp.aura.algoritmo.navegacion

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import pe.pucp.aura.algoritmo.campo.Confianza
import pe.pucp.aura.algoritmo.indoor.EstadoInercial
import pe.pucp.aura.algoritmo.mapa.Mapa
import pe.pucp.aura.algoritmo.outdoor.MonitorTrayecto
import pe.pucp.aura.algoritmo.ruta.Indicacion
import pe.pucp.aura.algoritmo.ruta.PlanificadorRuta
import pe.pucp.aura.algoritmo.ruta.PuntoRuta
import pe.pucp.aura.algoritmo.ruta.RutaCalculada

/*
 * Contrato entre el algoritmo y el frontend.
 *
 * Todo lo de este archivo viaja como JSON si hace falta: el frontend puede
 * leer `EstadoAura` y recibir `EventoAura` sin depender de Kotlin. Si el
 * frontend es Kotlin/Compose, usa directamente los objetos.
 *
 *   Frontend ──SolicitudRuta──► orquestador ──EstadoAura (continuo)──► Frontend
 *                                           ──EventoAura (puntuales)──►
 */

/** JSON con que se serializa todo el contrato. */
val JsonContrato: Json = Json {
    encodeDefaults = true
    explicitNulls = true
    ignoreUnknownKeys = true
    classDiscriminator = "evento"
}

// ---------- Entrada: lo que pide el frontend ----------

/**
 * Plantilla de selección de puntos.
 *
 * Todavía no está definido cómo elegirá el usuario los puntos en la interfaz
 * (lista, voz, cámara que lee la señalética…). Sea cual sea, el resultado se
 * reduce a esto: qué zona, desde dónde y hasta dónde. Los ids son los del JSON
 * del mapa (`puntos[].id`).
 */
@Serializable
data class SolicitudRuta(
    val centroId: String,
    val zonaId: String,
    /**
     * Punto de partida. null = desde donde está el usuario ahora (requiere que
     * su posición ya esté fijada con `iniciarEn`).
     */
    val origenId: String? = null,
    val destinoId: String,
    /**
     * true: además de calcular, arranca la navegación en vivo — si hay
     * `origenId`, se asume que el usuario está parado ahí y el seguimiento
     * empieza en ese punto.
     * false: sólo calcula y devuelve la ruta (vista previa).
     */
    val navegar: Boolean = true,
)

/**
 * Lo que el frontend puede ofrecer para elegir: centros, sus zonas y los
 * puntos de cada zona. Es la otra mitad de la plantilla de selección: con esto
 * se arma la lista (o el menú de voz) y lo elegido vuelve como [SolicitudRuta].
 */
@Serializable
data class OpcionesMapa(val centros: List<CentroOpcion>) {
    fun aJson(): String = JsonContrato.encodeToString(serializer(), this)

    companion object {
        fun desde(mapa: Mapa) = OpcionesMapa(
            mapa.centros.map { c ->
                CentroOpcion(
                    id = c.id,
                    nombre = c.nombre,
                    lat = c.geolocalizacionOutdoor.lat,
                    lng = c.geolocalizacionOutdoor.lng,
                    precisionM = c.geolocalizacionOutdoor.accuracyM,
                    zonas = c.zonas.map { z ->
                        ZonaOpcion(z.id, z.nombre, z.puntos.map { PlanificadorRuta.aPuntoRuta(it) })
                    },
                )
            }
        )
    }
}

@Serializable
data class CentroOpcion(
    val id: String,
    val nombre: String,
    /** Coordenada exterior, para el monitoreo de trayecto; null si no se midió. */
    val lat: Double?,
    val lng: Double?,
    val precisionM: Double?,
    val zonas: List<ZonaOpcion>,
)

@Serializable
data class ZonaOpcion(val id: String, val nombre: String, val puntos: List<PuntoRuta>)

/** Respuesta a una [SolicitudRuta], apta para JSON. */
@Serializable
data class RespuestaRuta(
    val ok: Boolean,
    val ruta: RutaCalculada? = null,
    /** PUNTO_INEXISTENTE, MISMO_PUNTO, SIN_CAMINO, FUERA_DEL_MAPA, SIN_POSICION. */
    val motivo: PlanificadorRuta.MotivoSinRuta? = null,
    /** Explicación en castellano, lista para mostrar o locutar. */
    val detalle: String? = null,
) {
    fun aJson(): String = JsonContrato.encodeToString(serializer(), this)

    companion object {
        fun desde(resultado: PlanificadorRuta.Resultado) = when (resultado) {
            is PlanificadorRuta.Resultado.Ok -> RespuestaRuta(ok = true, ruta = resultado.ruta)
            is PlanificadorRuta.Resultado.Error ->
                RespuestaRuta(ok = false, motivo = resultado.motivo, detalle = resultado.detalle)
        }
    }
}

// ---------- Salida continua: el estado ----------

@Serializable
enum class ModoAura {
    /** Sin sensores ni trayecto activos. */
    INACTIVO,

    /** En la calle o en el bus, con el monitoreo GNSS hacia una estación. */
    EXTERIOR,

    /** El GNSS dio por llegado; falta confirmar el ingreso a la estación. */
    APROXIMANDO,

    /** Dentro de la estación, con el PDR activo. */
    INTERIOR,
}

@Serializable
data class PuntoCercano(
    val id: String,
    val nombre: String,
    val distanciaM: Double,
    val nivel: Int,
)

/** Estado del módulo indoor y de la navegación sobre el mapa. */
@Serializable
data class EstadoNavegacion(
    val centroId: String? = null,
    val zonaId: String? = null,
    val inercial: EstadoInercial = EstadoInercial(),
    val puntoCercano: PuntoCercano? = null,
    val navegando: Boolean = false,
    /** Ruta vigente (en navegación) o la última calculada (vista previa). */
    val ruta: RutaCalculada? = null,
    val progresoM: Double = 0.0,
    val restanteM: Double? = null,
    val siguienteIndicacion: Indicacion? = null,
    val distanciaASiguienteM: Double? = null,
    /** Posición del usuario proyectada sobre la ruta, para dibujarla. */
    val xEnRuta: Double? = null,
    val yEnRuta: Double? = null,
    val errorLateralM: Double? = null,
    val desviado: Boolean = false,
    val desviosAcumulados: Int = 0,
    val llegada: Boolean = false,
    /** Mensaje del último problema (sin ruta, fuera del mapa…), o null. */
    val error: String? = null,
    /** En ruta, dudoso (se vigila, no se habla) o desviado (se avisó una vez). */
    val confianza: Confianza = Confianza.EN_RUTA,
    /** true si la zona se guía por campo (mapa con anchos). */
    val campoActivo: Boolean = false,
    /** Distancia caminable que falta, por el área caminable. (m) Sólo con campo. */
    val distanciaCaminableM: Double? = null,
    /** Pérdida de progreso acumulada. (m) Sólo con campo. */
    val perdidaProgresoM: Double? = null,
    /** Rumbo que más acerca al destino desde donde está. (grados) Sólo con campo. */
    val rumboSugerido: Double? = null,
)

/** Estado del módulo outdoor. */
@Serializable
data class EstadoExterior(
    val activo: Boolean = false,
    val fase: MonitorTrayecto.Estado = MonitorTrayecto.Estado.SIN_DESTINO,
    val destinoCentroId: String? = null,
    val destino: String? = null,
    val distanciaM: Double? = null,
    val rumboM: Double? = null,
    val precisionM: Double? = null,
    val velocidadKmh: Double? = null,
    val intervaloMs: Long = 10_000L,
    val lecturas: Int = 0,
    val lecturasIgnoradas: Int = 0,
    val ultimaAlerta: String? = null,
    /** No entra ninguna lectura GNSS utilizable desde hace rato. */
    val sinSenal: Boolean = false,
)

/** Todo lo que el frontend necesita pintar, en un solo objeto. */
@Serializable
data class EstadoAura(
    val modo: ModoAura = ModoAura.INACTIVO,
    val sensoresActivos: Boolean = false,
    val tieneMapa: Boolean = false,
    val interior: EstadoNavegacion = EstadoNavegacion(),
    val exterior: EstadoExterior = EstadoExterior(),
) {
    fun aJson(): String = JsonContrato.encodeToString(serializer(), this)
}

// ---------- Salida puntual: los eventos ----------

/**
 * Sucesos que el frontend debe atender una vez (locutar, vibrar, mostrar un
 * diálogo). Cada uno trae su frase lista en [texto].
 */
@Serializable
sealed class EventoAura {
    abstract val texto: String

    /** Una indicación de la ruta que toca anunciar ahora. */
    @Serializable
    @SerialName("aviso")
    data class Aviso(val indicacion: Indicacion, override val texto: String = indicacion.texto) : EventoAura()

    @Serializable
    @SerialName("ruta_iniciada")
    data class RutaIniciada(val ruta: RutaCalculada, override val texto: String) : EventoAura()

    @Serializable
    @SerialName("llegada")
    data class Llegada(val destino: PuntoRuta, override val texto: String) : EventoAura()

    @Serializable
    @SerialName("desvio")
    data class Desvio(val errorLateralM: Double, val desviosAcumulados: Int, override val texto: String) : EventoAura()

    @Serializable
    @SerialName("ruta_recalculada")
    data class RutaRecalculada(val ruta: RutaCalculada, override val texto: String) : EventoAura()

    /** Protocolo de contingencia del documento: desviaciones repetidas. */
    @Serializable
    @SerialName("solicitar_asistencia")
    data class SolicitarAsistencia(val motivo: String, override val texto: String) : EventoAura()

    @Serializable
    @SerialName("cambio_nivel")
    data class CambioNivel(val deltaMetros: Double, val nivel: Int, val fuente: String, override val texto: String) : EventoAura()

    /** Una esquina reconocida corrigió la posición. Informativo. */
    @Serializable
    @SerialName("referencia")
    data class ReferenciaReconocida(val puntoNombre: String, val factorZancada: Double, override val texto: String) : EventoAura()

    @Serializable
    @SerialName("sin_ruta")
    data class SinRuta(val motivo: String, override val texto: String) : EventoAura()

    /** Alerta del módulo outdoor (pre-arribo a 300 m, llegada a 50 m). */
    @Serializable
    @SerialName("alerta_exterior")
    data class AlertaExterior(val tipo: MonitorTrayecto.TipoAlerta, val estacion: String, val distanciaM: Double, override val texto: String) : EventoAura()

    fun aJson(): String = JsonContrato.encodeToString(serializer(), this)
}
