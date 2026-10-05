package pe.pucp.aura.algoritmo.indoor

import kotlin.math.pow

/**
 * Detector de pasos por umbral con histéresis, más el modelo de Weinberg para
 * estimar la longitud de cada paso (sección 3.2 del PDF).
 *
 * Trabaja sobre el módulo de TYPE_LINEAR_ACCELERATION, que Android ya entrega
 * sin gravedad y en **m/s²** (a diferencia de iOS, que la da en g). Por eso los
 * umbrales están en m/s².
 *
 * Android además expone TYPE_STEP_DETECTOR, un detector por hardware. La app
 * usa ambos: el del hardware como referencia de conteo y éste para obtener la
 * longitud de zancada, que el sensor del sistema no entrega.
 */
class StepDetector {

    data class Config(
        /** Umbral de subida: por encima de esto se confirma un pico. (m/s²) */
        var high: Double = 1.3,
        /** Umbral de bajada: hay que caer por debajo para armar el siguiente paso. (m/s²) */
        var low: Double = 0.5,
        /** Tiempo mínimo entre pasos, descarta rebotes. (s) */
        var minInterval: Double = 0.3,
        /** Coeficiente empírico K de la fórmula de Weinberg. */
        var weinbergK: Double = 0.5,
        /** Límites razonables para una zancada humana. (m) */
        var minLength: Double = 0.3,
        var maxLength: Double = 1.2,
    )

    data class Step(
        /** Longitud estimada por el modelo de Weinberg. (m) */
        val length: Double,
        val aMax: Double,
        val aMin: Double,
        val timestamp: Double,
    )

    var config = Config()

    private enum class State { IDLE, RISING }

    private var state = State.IDLE
    private var lastStepTime = Double.NEGATIVE_INFINITY
    private var windowMin = Double.POSITIVE_INFINITY
    private var windowMax = Double.NEGATIVE_INFINITY

    var stepCount: Int = 0
        private set

    fun reset() {
        state = State.IDLE
        lastStepTime = Double.NEGATIVE_INFINITY
        windowMin = Double.POSITIVE_INFINITY
        windowMax = Double.NEGATIVE_INFINITY
        stepCount = 0
    }

    /**
     * Sólo acumula la amplitud, sin detectar. Se usa cuando los pasos los
     * cuenta el detector por hardware (TYPE_STEP_DETECTOR) y de aquí sólo hace
     * falta la ventana para estimar la zancada.
     */
    fun acumular(magnitude: Double) {
        if (!magnitude.isFinite()) return
        windowMin = minOf(windowMin, magnitude)
        windowMax = maxOf(windowMax, magnitude)
    }

    /** Procesa una muestra. Devuelve el paso detectado, si lo hubo. */
    fun process(magnitude: Double, timestamp: Double): Step? {
        if (!magnitude.isFinite()) return null
        windowMin = minOf(windowMin, magnitude)
        windowMax = maxOf(windowMax, magnitude)

        return when (state) {
            State.IDLE -> {
                if (magnitude <= config.high || timestamp - lastStepTime <= config.minInterval) {
                    null
                } else {
                    state = State.RISING
                    lastStepTime = timestamp
                    val step = Step(
                        length = weinbergLength(windowMax, windowMin, config.weinbergK, config.minLength, config.maxLength),
                        aMax = windowMax,
                        aMin = windowMin,
                        timestamp = timestamp,
                    )
                    windowMin = Double.POSITIVE_INFINITY
                    windowMax = Double.NEGATIVE_INFINITY
                    stepCount++
                    step
                }
            }

            State.RISING -> {
                if (magnitude < config.low) state = State.IDLE
                null
            }
        }
    }

    /**
     * Longitud estimada para un paso reportado por TYPE_STEP_DETECTOR, usando la
     * amplitud acumulada desde el paso anterior. Permite aprovechar el detector
     * por hardware sin perder la estimación de zancada.
     */
    fun lengthForExternalStep(timestamp: Double): Step {
        val step = Step(
            length = weinbergLength(windowMax, windowMin, config.weinbergK, config.minLength, config.maxLength),
            aMax = windowMax,
            aMin = windowMin,
            timestamp = timestamp,
        )
        windowMin = Double.POSITIVE_INFINITY
        windowMax = Double.NEGATIVE_INFINITY
        lastStepTime = timestamp
        stepCount++
        return step
    }

    companion object {
        /** Modelo de Weinberg: longitud ≈ K · (a_max − a_min)^(1/4), acotada. */
        fun weinbergLength(
            aMax: Double,
            aMin: Double,
            k: Double,
            minLength: Double,
            maxLength: Double,
        ): Double {
            // Si todavía no hubo muestras la ventana está invertida (±infinito).
            if (!aMax.isFinite() || !aMin.isFinite()) return minLength
            val delta = maxOf(0.0, aMax - aMin)
            val length = k * delta.pow(0.25)
            return minOf(maxLength, maxOf(minLength, length))
        }
    }
}
