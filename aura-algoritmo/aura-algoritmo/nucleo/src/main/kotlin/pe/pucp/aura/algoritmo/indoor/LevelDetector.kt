package pe.pucp.aura.algoritmo.indoor

import kotlin.math.abs

/**
 * Detector de cambio de nivel (piso) de la sección 3.2 del PDF.
 *
 * El Galaxy S24 tiene barómetro (TYPE_PRESSURE), así que esto se implementa
 * tal cual lo especifica el documento: media móvil de ~1 s sobre la señal,
 * umbral de 2 m y histéresis de 1.5 s sostenidos para descartar ruido de
 * puertas o corrientes de aire.
 *
 * Recibe altitud ya en metros; la conversión de hPa a metros la hace la capa
 * de sensores con SensorManager.getAltitude(), para no meter dependencias de
 * Android en este módulo.
 */
class LevelDetector {

    data class Config(
        /**
         * Desnivel mínimo para considerar un cambio de piso. (m)
         *
         * Es el umbral de 2 m que fija el PDF. **No** debe atarse a la
         * tolerancia Z del emparejador de puntos: son dos cosas distintas
         * (una decide "esto es otro piso", la otra "esto es el mismo punto
         * que ya registré"), y atarlas hacía que bajar la tolerancia de
         * emparejamiento a medio metro convirtiera cualquier corriente de
         * aire en un cambio de piso.
         */
        var threshold: Double = 2.0,
        /** Tiempo que debe sostenerse el desnivel. (s) */
        var sustained: Double = 1.5,
        /** Ventana de la media móvil sobre la altitud. (s) */
        var smoothingWindow: Double = 1.0,
        /** Margen dentro del cual la altitud se considera asentada. (m) */
        var settleBand: Double = 0.6,
        /** Tiempo que debe permanecer dentro de la banda para re-armar. (s) */
        var settleTime: Double = 2.0,
        /** Tope de espera antes de re-armar aunque no se asiente. (s) */
        var settleTimeout: Double = 12.0,
    )

    enum class Direction { SUBIDA, BAJADA }

    data class LevelEvent(
        val direction: Direction,
        val deltaMeters: Double,
        val timestamp: Double,
    )

    var config = Config()

    private var referenceAltitude: Double? = null
    private var sustainedCounter = 0.0
    private var lastTimestamp: Double? = null
    private val window = ArrayDeque<Pair<Double, Double>>() // (t, altitud)

    /**
     * Tras emitir, el detector no vuelve a armarse hasta que la altitud se
     * asienta. Sin esto, un tramo de escalera de 4 m emitía dos eventos (uno a
     * los 2 m y otro al llegar) y la cuenta de pisos salía doblada; además la
     * re-referencia caía a mitad de la subida en vez de en el descanso.
     */
    private var settlingSince: Double? = null
    private var settleAnchor: Double = 0.0
    private var settleStarted: Double = 0.0

    var smoothedAltitude: Double = 0.0
        private set

    /** Desnivel actual respecto de la referencia. (m) */
    var currentDelta: Double = 0.0
        private set

    /** ¿Se está esperando a que la altitud se asiente tras un evento? */
    val asentando: Boolean get() = settlingSince != null

    /**
     * Reinicia la referencia barométrica. Equivale a la señal `reset_origen`
     * que el PDF define como entrada desde la Raspberry Pi al entrar a una
     * estación nueva; aquí se dispara al fijar el origen de la zona.
     */
    fun resetReference() {
        referenceAltitude = null
        sustainedCounter = 0.0
        lastTimestamp = null
        window.clear()
        currentDelta = 0.0
        settlingSince = null
    }

    /** Procesa una lectura de altitud. Devuelve el evento si se confirmó uno. */
    fun process(altitudeMeters: Double, timestamp: Double): LevelEvent? {
        window.addLast(timestamp to altitudeMeters)
        while (window.isNotEmpty() && timestamp - window.first().first > config.smoothingWindow) {
            window.removeFirst()
        }
        smoothedAltitude = window.sumOf { it.second } / window.size

        val reference = referenceAltitude
        if (reference == null) {
            referenceAltitude = smoothedAltitude
            lastTimestamp = timestamp
            return null
        }

        val dt = lastTimestamp?.let { timestamp - it } ?: 0.0
        lastTimestamp = timestamp

        currentDelta = smoothedAltitude - reference

        // --- Fase de asentamiento: se acaba de emitir un evento y todavía no
        // se sabe a qué altura termina el tramo.
        if (settlingSince != null) {
            if (abs(smoothedAltitude - settleAnchor) > config.settleBand) {
                // Sigue subiendo o bajando: se mueve el ancla y se reinicia.
                settleAnchor = smoothedAltitude
                settlingSince = timestamp
            }
            val quieta = timestamp - (settlingSince ?: timestamp) >= config.settleTime
            val agotado = timestamp - settleStarted >= config.settleTimeout
            if (quieta || agotado) {
                // Re-referencia en el descanso real, no a mitad de la subida.
                referenceAltitude = smoothedAltitude
                currentDelta = 0.0
                settlingSince = null
            }
            sustainedCounter = 0.0
            return null
        }

        sustainedCounter = if (abs(currentDelta) >= config.threshold) sustainedCounter + dt else 0.0
        if (sustainedCounter < config.sustained) return null

        val event = LevelEvent(
            direction = if (currentDelta > 0) Direction.SUBIDA else Direction.BAJADA,
            deltaMeters = currentDelta,
            timestamp = timestamp,
        )
        sustainedCounter = 0.0
        settlingSince = timestamp
        settleStarted = timestamp
        settleAnchor = smoothedAltitude
        return event
    }
}

/**
 * Respaldo para dispositivos sin barómetro: estima el desnivel integrando dos
 * veces la aceleración vertical, con histéresis de estabilidad. Bastante menos
 * preciso — sólo se usa si TYPE_PRESSURE no existe.
 */
class AccelerometerLevelDetector {

    data class Config(
        /** (m/s²) */
        var activeThreshold: Double = 0.8,
        var stableInterval: Double = 0.9,
        var minDelta: Double = 0.3,
        var maxDelta: Double = 6.0,
    )

    var config = Config()

    private enum class State { FLAT, CLIMBING }

    private var state = State.FLAT
    private var episodeVelocity = 0.0
    private var episodeDisplacement = 0.0
    private var lastActive = 0.0

    fun reset() {
        state = State.FLAT
        episodeVelocity = 0.0
        episodeDisplacement = 0.0
        lastActive = 0.0
    }

    /** `verticalAcceleration` en m/s², ya sin gravedad. */
    fun process(verticalAcceleration: Double, dt: Double, timestamp: Double): Double? {
        val isActive = abs(verticalAcceleration) > config.activeThreshold

        if (isActive) {
            lastActive = timestamp
            if (state == State.FLAT) {
                state = State.CLIMBING
                episodeVelocity = 0.0
                episodeDisplacement = 0.0
            }
            episodeVelocity += verticalAcceleration * dt
            episodeDisplacement += episodeVelocity * dt
            return null
        }

        if (state != State.CLIMBING || timestamp - lastActive <= config.stableInterval) return null
        state = State.FLAT
        val delta = episodeDisplacement
        if (abs(delta) < config.minDelta) return null
        return minOf(config.maxDelta, maxOf(-config.maxDelta, delta))
    }
}
