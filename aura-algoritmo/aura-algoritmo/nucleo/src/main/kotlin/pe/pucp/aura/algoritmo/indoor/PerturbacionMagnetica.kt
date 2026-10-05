package pe.pucp.aura.algoritmo.indoor

import pe.pucp.aura.algoritmo.comun.Vector3
import kotlin.math.abs
import kotlin.math.asin

/**
 * Detector de perturbación magnética local.
 *
 * El sistema sólo avisa (`SENSOR_STATUS_ACCURACY_LOW`) cuando el magnetómetro
 * está descalibrado, no cuando el campo que mide está deformado por el entorno.
 * Dentro de una estación del Metropolitano eso pasa constantemente: vigas,
 * torniquetes, escaleras mecánicas, cables de alimentación. El compás se tuerce
 * decenas de grados durante unos metros y, si se le cree, el PDR se desvía.
 *
 * El campo terrestre tiene en un lugar dado un **módulo** y una **inclinación**
 * (ángulo con la horizontal) prácticamente constantes. Una masa de hierro
 * cercana cambia ambos. Si cualquiera de los dos se aparta de la referencia, la
 * lectura no es el campo terrestre y el compás no es fiable: el
 * [HeadingFusion] pasa a confiar en el giroscopio hasta que se normaliza.
 *
 * La referencia se aprende sola, y sólo con lecturas no perturbadas, para que
 * un tramo largo junto a una estructura metálica no la arrastre.
 */
class PerturbacionMagnetica(var config: Config = Config()) {

    data class Config(
        /** Desviación relativa del módulo que se tolera. */
        var toleranciaModulo: Double = 0.15,
        /** Desviación de la inclinación que se tolera. (grados) */
        var toleranciaInclinacion: Double = 8.0,
        /** Lecturas con que se fija la referencia inicial. */
        var muestrasIniciales: Int = 50,
        /** Constante de adaptación lenta de la referencia. (muestras) */
        var muestrasAdaptacion: Double = 2_000.0,
        /**
         * Módulo del campo terrestre esperado, si se conoce. (µT)
         *
         * En Lima ronda los 25 µT. Si se deja en null se aprende de las primeras
         * lecturas, que es más robusto frente a un magnetómetro con sesgo de
         * hierro duro mal calibrado (que daría otro módulo en todas partes).
         */
        var moduloEsperado: Double? = null,
        /**
         * Lecturas perturbadas seguidas tras las que se vuelve a aprender la
         * referencia (~20 s a 50 Hz).
         *
         * Red de seguridad: si la referencia se aprendió dentro de una zona
         * deformada, todo lo de después parecería perturbado y el rumbo iría
         * sólo con el giroscopio para siempre, derivando. Una perturbación
         * real de estructura metálica dura lo que se tarda en pasar junto a
         * ella, no veinte segundos seguidos.
         */
        var muestrasParaReaprender: Int = 1_000,
    )

    var perturbado: Boolean = false
        private set

    /** Módulo de referencia aprendido. (µT) */
    var moduloReferencia: Double? = null
        private set

    /** Inclinación de referencia aprendida. (grados) */
    var inclinacionReferencia: Double? = null
        private set

    private var perturbadasSeguidas = 0
    private val inicialesModulo = mutableListOf<Double>()
    private val inicialesInclinacion = mutableListOf<Double>()

    fun reset() {
        perturbado = false
        perturbadasSeguidas = 0
        moduloReferencia = null
        inclinacionReferencia = null
        inicialesModulo.clear()
        inicialesInclinacion.clear()
    }

    /** Procesa una lectura y devuelve si el campo está perturbado. */
    fun procesar(campo: Vector3, gravedad: Vector3): Boolean {
        val modulo = campo.magnitude
        val g = gravedad.magnitude
        if (modulo < 1e-3 || g < 1e-3) return perturbado

        // Inclinación: ángulo del campo bajo la horizontal. La gravedad de
        // Android apunta hacia arriba, así que la componente hacia abajo del
        // campo es −m·ĝ.
        val inclinacion = Math.toDegrees(asin((-campo.dot(gravedad) / (modulo * g)).coerceIn(-1.0, 1.0)))

        val refModulo = moduloReferencia
        val refInclinacion = inclinacionReferencia
        if (refModulo == null || refInclinacion == null) {
            inicialesModulo += modulo
            inicialesInclinacion += inclinacion
            if (inicialesModulo.size >= config.muestrasIniciales) {
                moduloReferencia = config.moduloEsperado ?: mediana(inicialesModulo)
                inclinacionReferencia = mediana(inicialesInclinacion)
                inicialesModulo.clear()
                inicialesInclinacion.clear()
            }
            return false
        }

        perturbado = abs(modulo - refModulo) / refModulo > config.toleranciaModulo ||
            abs(inclinacion - refInclinacion) > config.toleranciaInclinacion

        perturbadasSeguidas = if (perturbado) perturbadasSeguidas + 1 else 0
        if (perturbadasSeguidas >= config.muestrasParaReaprender) {
            reset()
            return false
        }

        // Adaptación lenta, sólo con lecturas sanas.
        if (!perturbado) {
            val alfa = 1.0 / config.muestrasAdaptacion
            if (config.moduloEsperado == null) moduloReferencia = refModulo + alfa * (modulo - refModulo)
            inclinacionReferencia = refInclinacion + alfa * (inclinacion - refInclinacion)
        }
        return perturbado
    }

    private fun mediana(valores: List<Double>): Double {
        val o = valores.sorted()
        return if (o.size % 2 == 1) o[o.size / 2] else (o[o.size / 2 - 1] + o[o.size / 2]) / 2
    }
}
