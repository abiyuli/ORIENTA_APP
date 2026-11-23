package pe.pucp.aura.algoritmo.indoor

import pe.pucp.aura.algoritmo.comun.AngleMath
import pe.pucp.aura.algoritmo.comun.Vector3
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.hypot
import kotlin.math.min

/**
 * Pipeline de rumbo de la sección 3.2 del documento del módulo indoor:
 * solución por gestos (acelerómetro + magnetómetro) → integrador de giroscopio
 * → controlador PI → filtro complementario, con ponderación adaptativa que hace
 * las veces del RAKF.
 *
 * ## Tres correcciones respecto de la versión del APK de mapeo anterior
 *
 * **1. El compás estaba espejado.** La fórmula de la solución por gestos del
 * documento es la de la nota de aplicación AN4248, que supone ejes x‑adelante,
 * y‑derecha, z‑abajo. Android usa x‑derecha, y‑parte superior, z‑fuera de la
 * pantalla, y se le pasaban sus ejes sin remapear. Resultado: apuntando al norte
 * daba 270°, al este 180°, al sur 90° — giraba al revés. El mapa salía como su
 * imagen especular; las distancias se conservan (por eso rutas y sensado
 * funcionaban), pero cualquier indicación de "gira a la derecha" habría salido
 * invertida. Ver [gestureSolution].
 *
 * **2. Los pesos del filtro complementario estaban intercambiados** (el error
 * viene del propio documento). En un complementario la componente lenta — el
 * compás — lleva el peso pequeño dt/(τ+dt), y la rápida — el giroscopio — el
 * grande τ/(τ+dt). Estaba al revés: el compás se llevaba el 83 % en cada
 * corrección y, sumado al PI, el rumbo era en la práctica el compás crudo. Peor:
 * ante interferencia magnética τ se triplica, y con los pesos invertidos eso
 * daba **más** peso al compás perturbado, justo lo contrario de lo que
 * pretende la ponderación adaptativa.
 *
 * **3. El PI se aplicaba sobre el ángulo, no sobre la tasa.** Sumar Kp·error al
 * ángulo cada 0.2 s borra el 80 % del error de golpe, independientemente del
 * tiempo transcurrido. En el filtro de Mahony (referencia [5] del documento) la
 * corrección PI es una **velocidad angular**: se multiplica por dt, y el
 * término integral converge al sesgo del giroscopio en °/s.
 *
 * Además, la integral deja de aprender mientras hay perturbación magnética: un
 * sesgo "aprendido" de un compás desviado por un torniquete se arrastraría
 * después durante todo el recorrido.
 */
class HeadingFusion {

    data class Config(
        /** Ganancia proporcional del PI, en forma de tasa. (1/s) — valor del documento. */
        var kp: Double = 0.8,
        /** Ganancia integral del PI. (1/s²) — valor del documento. */
        var ki: Double = 0.05,
        /** Constante de tiempo del filtro complementario. (s) — valor del documento. */
        var tau: Double = 1.0,
        /**
         * La corrección PI + complementario NO se evalúa en cada muestra cruda:
         * la integración del giro corre a tasa completa y la corrección se
         * limita a este intervalo, del orden del periodo de un paso.
         */
        var fusionInterval: Double = 0.2,
        /** Sensibilidad de la ponderación adaptativa ante aceleración no gravitacional. */
        var adaptiveSensitivity: Double = 0.6,
        /**
         * Tope del término integral (anti-windup), en °·s. Con Ki = 0.05 limita
         * el sesgo que puede aprender a ±2 °/s, más que el de cualquier
         * giroscopio de teléfono ya calibrado por el sistema.
         */
        var integralMaximo: Double = 40.0,
        /**
         * Compuerta de innovación del compás. (grados) Si θ_a discrepa del
         * giroscopio más que esto, esa corrección no se aplica: un compás que
         * salta 20° en 0.2 s mientras el giroscopio no giró es una anomalía
         * local (columna, torniquete) que [PerturbacionMagnetica] no siempre ve,
         * porque el módulo del campo casi no cambia. 0 = desactivada (como antes).
         */
        var compuertaInnovacion: Double = 20.0,
        /**
         * Tiempo que la discrepancia debe sostenerse para volver a creerle al
         * compás. (s) Si dura más, el equivocado era el giroscopio (deriva
         * acumulada) y se vuelve a corregir con normalidad.
         */
        var persistenciaCompuerta: Double = 3.0,
    )

    var config = Config()

    /** θ_r — rumbo final del pipeline. (grados, 0 = norte magnético, horario) */
    var heading: Double = 0.0
        private set

    /** θ_g — integración del giroscopio, que la corrección va realineando. */
    var gyroHeading: Double = 0.0
        private set

    /** θ_a — solución por gestos; null hasta la primera lectura válida. */
    var gestureHeading: Double? = null
        private set

    /** ¿La última corrección ignoró el compás por campo deformado? */
    var compassIgnored: Boolean = false
        private set

    /** ¿La última corrección se descartó por la compuerta de innovación? */
    var compuertaActiva: Boolean = false
        private set

    /** Tau efectivo de la última corrección, para mostrarlo en la UI. */
    var effectiveTau: Double = 1.0
        private set

    /** Sesgo del giroscopio estimado por el término integral. (°/s) */
    val sesgoEstimado: Double get() = config.ki * integralError

    private var integralError: Double = 0.0
    private var lastFusionTime: Double? = null

    /**
     * La compuerta sólo actúa una vez que giroscopio y compás coincidieron:
     * tras un reset el rumbo inicial puede estar a 180° del compás y debe
     * converger con normalidad.
     */
    private var alineado = false

    /** Instante en que empezó la discrepancia actual, o null si no la hay. */
    private var fueraDesde: Double? = null

    fun reset(initialHeading: Double = 0.0) {
        heading = AngleMath.normalize(initialHeading)
        gyroHeading = heading
        gestureHeading = null
        integralError = 0.0
        lastFusionTime = null
        effectiveTau = config.tau
        alineado = false
        fueraDesde = null
        compuertaActiva = false
    }

    /** Alimenta el pipeline con una nueva lectura de θ_a. Ignora lecturas degeneradas. */
    fun updateGestureSolution(theta: Double) {
        if (!theta.isFinite()) return
        gestureHeading = AngleMath.normalize(theta)
    }

    /**
     * θ_g += ω · dt. Suave y de baja latencia, pero acumula deriva.
     * Se llama en cada muestra del giroscopio.
     *
     * @param rateDegreesPerSecond velocidad de giro alrededor de la **vertical**,
     *   positiva en sentido horario visto desde arriba. Usar [tasaDeGuinada]
     *   para obtenerla del giroscopio.
     */
    fun integrateGyro(rateDegreesPerSecond: Double, dt: Double) {
        if (!rateDegreesPerSecond.isFinite() || dt <= 0) return
        gyroHeading = AngleMath.normalize(gyroHeading + rateDegreesPerSecond * dt)
        // Entre correcciones el rumbo mostrado sigue al giro: suave y responsivo.
        heading = gyroHeading
    }

    /**
     * Corrige la deriva del giroscopio contra θ_a.
     *
     * @param timestamp reloj monótono de la muestra, en segundos.
     * @param accelMagnitude módulo de la aceleración lineal en m/s²; con el
     *   teléfono quieto vale ~0. Se usa para desconfiar del compás durante
     *   movimientos bruscos.
     * @param magneticDisturbance true si el sistema reporta el magnetómetro
     *   poco fiable: se sigue usando el compás, pero con menos peso (la
     *   ponderación adaptativa del documento).
     * @param compassInvalid true si se sabe que la lectura del compás está
     *   mal — el campo local está deformado (torniquetes, vigas, escaleras
     *   mecánicas; ver [PerturbacionMagnetica]). Entonces no se corrige en
     *   absoluto y el rumbo sigue sólo al giroscopio: con el peso reducido, un
     *   torniquete todavía torcía el rumbo ~28° en dos segundos.
     * @return true si en esta llamada se corrigió.
     */
    fun correct(
        timestamp: Double,
        accelMagnitude: Double,
        magneticDisturbance: Boolean,
        compassInvalid: Boolean = false,
    ): Boolean {
        val thetaA = gestureHeading ?: return false

        val last = lastFusionTime
        if (last == null) {
            lastFusionTime = timestamp
            return false
        }
        val dt = timestamp - last
        if (dt < config.fusionInterval) return false
        lastFusionTime = timestamp
        compassIgnored = compassInvalid
        // No se pone tau = ∞ para señalarlo: este valor viaja en el estado JSON
        // hacia el frontend, e Infinity no es JSON válido.
        if (compassInvalid) {
            fueraDesde = null
            compuertaActiva = false
            return false
        }
        // Tras un hueco largo (pantalla apagada) no tiene sentido integrar el
        // error de todo el intervalo de golpe.
        val dtUtil = min(dt, 1.0)

        // --- Compuerta de innovación: ¿el compás dice algo que el giroscopio
        // no vio? Si es reciente, no se le cree; si persiste, sí.
        val innovacion = AngleMath.difference(gyroHeading, thetaA)
        val umbral = config.compuertaInnovacion
        if (umbral > 0 && alineado) {
            if (abs(innovacion) > umbral) {
                val desde = fueraDesde ?: timestamp.also { fueraDesde = it }
                if (timestamp - desde < config.persistenciaCompuerta) {
                    compuertaActiva = true
                    return false
                }
            } else {
                fueraDesde = null
            }
        }
        compuertaActiva = false
        if (umbral <= 0 || abs(innovacion) <= umbral) alineado = true

        // --- Ponderación adaptativa (sustituto simplificado del RAKF).
        val tau = adaptiveTau(
            base = config.tau,
            accelMagnitude = accelMagnitude,
            magneticDisturbance = magneticDisturbance,
            sensitivity = config.adaptiveSensitivity,
        )
        effectiveTau = tau
        // 1 en condiciones normales, menor cuanto menos se confía en el compás.
        val confianza = config.tau / tau

        // --- Controlador PI en forma de tasa (Mahony): la corrección es una
        // velocidad angular que se integra durante dt.
        val error = AngleMath.difference(gyroHeading, thetaA)
        if (!magneticDisturbance) {
            integralError = (integralError + error * dtUtil)
                .coerceIn(-config.integralMaximo, config.integralMaximo)
        }
        val correccion = (config.kp * confianza * error + config.ki * integralError) * dtUtil
        val corrected = AngleMath.normalize(gyroHeading + correccion)

        // --- Filtro complementario, circular para no saltar al cruzar el norte.
        // Peso del compás (componente lenta) = dt/(τ+dt).
        val pesoCompas = dtUtil / (tau + dtUtil)
        val fused = AngleMath.normalize(
            corrected + pesoCompas * AngleMath.difference(corrected, thetaA)
        )

        gyroHeading = fused // el giro sigue integrando desde el valor ya corregido
        heading = fused
        return true
    }

    companion object {

        /**
         * θ_a: rumbo absoluto con compensación de inclinación, a partir del
         * vector gravedad y del campo magnético en ejes del dispositivo.
         *
         * Se construye la terna del mundo en coordenadas del teléfono, como hace
         * `SensorManager.getRotationMatrix`:
         *
         *   este  = m × g        (perpendicular a la vertical y al campo)
         *   norte = g × este
         *
         * y se mide el azimut del vector "adelante" del teléfono sobre ese plano.
         *
         * "Adelante" es la parte superior del teléfono **menos** la normal de la
         * pantalla (y − z). No se usa el eje y a secas, que es lo que hace
         * `getOrientation`, porque con el teléfono vertical — como se lleva al
         * leer la pantalla caminando — el eje y apunta al techo y su azimut es
         * indefinido. La proyección horizontal de y − z no se anula en ninguna
         * inclinación entre plano y vertical: plano apunta con la parte superior,
         * vertical apunta con la espalda del teléfono, y en medio con una mezcla.
         *
         * @param gravity vector gravedad (TYPE_GRAVITY), convención de Android:
         *   (0, 0, +9.81) con el teléfono plano boca arriba.
         * @return grados en [0, 360), 0 = norte magnético, sentido horario; o NaN
         *   si la geometría es degenerada (campo paralelo a la vertical,
         *   magnetómetro saturado).
         */
        fun gestureSolution(gravity: Vector3, magneticField: Vector3): Double {
            val este = magneticField.cross(gravity).normalizado() ?: return Double.NaN
            val norte = gravity.cross(este).normalizado() ?: return Double.NaN
            val e = ADELANTE.dot(este)
            val n = ADELANTE.dot(norte)
            if (hypot(e, n) < 1e-3) return Double.NaN
            return AngleMath.fromRadians(atan2(e, n))
        }

        /**
         * Velocidad de giro alrededor de la vertical del mundo, en °/s, positiva
         * en sentido horario visto desde arriba (la convención del rumbo).
         *
         * Es la proyección de la velocidad angular sobre el vector gravedad. La
         * versión anterior tomaba sin más la componente z del giroscopio, que
         * sólo coincide con la vertical si el teléfono va plano: inclinado 45°
         * en la mano, un giro de 90° se registraba como 64°, y con el teléfono
         * vertical los giros directamente no se veían.
         *
         * El signo menos viene de que el giroscopio de Android es positivo en
         * sentido antihorario alrededor de cada eje, y el rumbo crece en horario.
         */
        fun tasaDeGuinada(giroscopioRadS: Vector3, gravity: Vector3): Double {
            if (gravity.magnitude < 1e-3) return -Math.toDegrees(giroscopioRadS.z)
            return -Math.toDegrees(giroscopioRadS.proyectarSobre(gravity))
        }

        /** Más tau ⇒ más peso al giroscopio ⇒ menos confianza en el compás. */
        fun adaptiveTau(
            base: Double,
            accelMagnitude: Double,
            magneticDisturbance: Boolean,
            sensitivity: Double,
        ): Double {
            // accelMagnitude en m/s²; en reposo la aceleración lineal ≈ 0.
            val excess = maxOf(0.0, accelMagnitude - 1.0)
            var factor = 1 + excess * sensitivity
            if (magneticDisturbance) factor *= 3
            return min(base * 6, base * factor)
        }

        /** Parte superior del teléfono menos la normal de la pantalla. */
        private val ADELANTE = Vector3(0.0, 1.0, -1.0)
    }
}
