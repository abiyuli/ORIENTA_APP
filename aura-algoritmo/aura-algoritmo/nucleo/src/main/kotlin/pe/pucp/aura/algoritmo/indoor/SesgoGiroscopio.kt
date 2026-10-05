package pe.pucp.aura.algoritmo.indoor

import kotlin.math.abs

/**
 * Estimador del sesgo del giroscopio en la guiñada, aprendido en reposo.
 *
 * `TYPE_GYROSCOPE` ya viene calibrado por el sistema, pero conserva un sesgo
 * residual de décimas de °/s que cambia con la temperatura. Integrado, eso son
 * varios grados por minuto de rumbo inventado: en un pasillo de 40 m, un error
 * de 5° desplaza el punto de llegada 3.5 m hacia un lado.
 *
 * El PI del [HeadingFusion] también estima el sesgo, pero contra el compás, y
 * dentro de una estación el compás es justo lo que menos se puede creer
 * (estructuras de acero, torniquetes, escaleras mecánicas). En reposo, en
 * cambio, la guiñada verdadera es cero por definición: lo que marque el
 * giroscopio es sesgo puro, sin depender del campo magnético.
 */
class SesgoGiroscopio(var config: Config = Config()) {

    data class Config(
        /** Por debajo de esto se considera que el teléfono no gira. (°/s) */
        var umbralGiro: Double = 3.0,
        /** Por debajo de esto se considera que no hay aceleración. (m/s²) */
        var umbralAceleracion: Double = 0.35,
        /** Tiempo que debe sostenerse la quietud antes de aprender. (s) */
        var quietudMinima: Double = 0.8,
        /** Constante de tiempo del aprendizaje. (s) */
        var constanteAprendizaje: Double = 4.0,
        /** Tope del sesgo que se admite. (°/s) */
        var sesgoMaximo: Double = 2.0,
    )

    /** Sesgo estimado de la guiñada. (°/s) */
    var sesgo: Double = 0.0
        private set

    /** ¿Se está aprendiendo ahora mismo? */
    var enReposo: Boolean = false
        private set

    private var quietoDesde: Double? = null

    fun reset() {
        sesgo = 0.0
        enReposo = false
        quietoDesde = null
    }

    /**
     * Procesa una muestra y devuelve la guiñada ya sin sesgo.
     *
     * @param tasaGuinada velocidad alrededor de la vertical, horaria positiva. (°/s)
     * @param aceleracionLineal módulo de la aceleración sin gravedad. (m/s²)
     */
    fun corregir(tasaGuinada: Double, aceleracionLineal: Double, dt: Double, timestamp: Double): Double {
        val quieto = abs(tasaGuinada - sesgo) < config.umbralGiro &&
            aceleracionLineal < config.umbralAceleracion

        if (!quieto) {
            quietoDesde = null
            enReposo = false
        } else {
            val desde = quietoDesde ?: timestamp.also { quietoDesde = it }
            enReposo = timestamp - desde >= config.quietudMinima
            if (enReposo && dt > 0 && dt < 0.5) {
                val alfa = dt / (config.constanteAprendizaje + dt)
                sesgo = (sesgo + alfa * (tasaGuinada - sesgo))
                    .coerceIn(-config.sesgoMaximo, config.sesgoMaximo)
            }
        }
        return tasaGuinada - sesgo
    }
}
