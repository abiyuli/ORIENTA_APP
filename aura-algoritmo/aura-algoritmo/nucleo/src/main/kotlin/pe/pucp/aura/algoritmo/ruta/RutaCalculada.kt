package pe.pucp.aura.algoritmo.ruta

import kotlinx.serialization.Serializable

/**
 * Ruta ya trazada y lista para el frontend.
 *
 * Todo lo de este archivo es serializable a JSON, de modo que el frontend puede
 * estar escrito en lo que sea (Compose, React Native, Flutter, una WebView):
 * recibe esta estructura y no necesita saber nada de sensores ni de grafos.
 */
@Serializable
data class RutaCalculada(
    val centroId: String,
    val zonaId: String,
    /** Primer punto de la ruta: un punto guardado o la posición del usuario. */
    val origen: PuntoRuta,
    val destino: PuntoRuta,
    /** Polilínea completa, en orden. */
    val puntos: List<PuntoRuta>,
    /** Segmentos entre puntos consecutivos. `tramos[i]` va de `puntos[i]` a `puntos[i+1]`. */
    val tramos: List<Tramo>,
    /** Instrucciones paso a paso, listas para mostrar o locutar. */
    val indicaciones: List<Indicacion>,
    val distanciaTotalM: Double,
    /** Estimado a paso de peatón con bastón (ver PlanificadorRuta.Config). */
    val tiempoEstimadoS: Double,
    /** Pisos que atraviesa, en orden de aparición. */
    val pisos: List<Int>,
    /** true si parte de la posición actual del usuario y no de un punto guardado. */
    val desdePosicionActual: Boolean,
)

@Serializable
data class PuntoRuta(
    /** Id del punto en el JSON del mapa; null si es una posición intermedia calculada. */
    val id: String?,
    val nombre: String,
    /** Tipo del punto tal como aparece en el JSON ("entrada", "servicio"…), si es un punto guardado. */
    val tipo: String?,
    val x: Double,
    val y: Double,
    val z: Double,
    val nivel: Int,
    /** true para la posición del usuario o su proyección sobre un pasillo. */
    val virtual: Boolean = false,
)

@Serializable
data class Tramo(
    val desde: Int,
    val hacia: Int,
    val distanciaM: Double,
    /** Rumbo absoluto del tramo. (grados, 0 = norte magnético, horario) */
    val rumboGrados: Double,
    val deltaZ: Double,
    /** Desplazamiento en planta. (m) — casi 0 en un ascensor, varios metros en una escalera. */
    val horizontalM: Double,
    /** Pisos que se suben (+) o bajan (−) en este tramo. */
    val cambioNivel: Int,
    /** Distancia acumulada desde el inicio de la ruta hasta el comienzo del tramo. */
    val inicioM: Double,
    /** Escalera, rampa o ascensor: tramo cuyo desplazamiento es sobre todo vertical. */
    val vertical: Boolean,
)

@Serializable
enum class TipoIndicacion {
    INICIO,
    SEGUIR_RECTO,
    GIRO_LIGERO_DERECHA,
    GIRO_DERECHA,
    GIRO_CERRADO_DERECHA,
    GIRO_LIGERO_IZQUIERDA,
    GIRO_IZQUIERDA,
    GIRO_CERRADO_IZQUIERDA,
    MEDIA_VUELTA,
    SUBIR,
    BAJAR,
    LLEGADA,
}

@Serializable
data class Indicacion(
    /** Posición en la lista, desde 0. */
    val orden: Int,
    val tipo: TipoIndicacion,
    /** Frase completa en castellano, lista para TTS. */
    val texto: String,
    /** Metros a recorrer después de la maniobra, hasta la siguiente. */
    val distanciaM: Double,
    /** Distancia desde el inicio de la ruta a la que ocurre la maniobra. */
    val enM: Double,
    /** Índice en `RutaCalculada.puntos` del punto donde se hace la maniobra. */
    val puntoIndice: Int,
    val puntoId: String?,
    val puntoNombre: String,
    /** Nombre del punto al que se llega tras esta indicación. */
    val haciaNombre: String,
    /** Rumbo absoluto de salida. (grados) */
    val rumboGrados: Double,
    /** "norte", "noreste"… */
    val cardinal: String,
    /** Giro respecto de la dirección que se traía: + derecha, − izquierda. (grados) */
    val giroGrados: Double,
    /** El giro en posición horaria: 12 = de frente, 3 = derecha, 9 = izquierda. */
    val reloj: Int?,
    /** Piso en que se queda el usuario tras la indicación. */
    val nivel: Int,
)
