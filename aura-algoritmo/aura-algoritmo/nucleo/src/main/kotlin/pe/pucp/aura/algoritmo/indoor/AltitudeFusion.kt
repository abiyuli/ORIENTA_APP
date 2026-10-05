package pe.pucp.aura.algoritmo.indoor

import kotlin.math.abs
import kotlin.math.sqrt

/**
 * Estimador continuo de altura relativa al origen de la zona — el eje Z del
 * mapeo.
 *
 * ## Por qué existe
 *
 * El detector de nivel ([LevelDetector]) responde a la especificación del PDF:
 * emite `evento_nivel` cuando hay **2 m sostenidos durante 1.5 s**. Eso es lo
 * correcto para avisar "cambiaste de piso" por BLE, pero es una fuente pésima
 * de *coordenada*:
 *
 *  - una rampa, un mezanine o un tramo corto de escalera (menos de 2 m) nunca
 *    genera evento, y el punto se guarda con la Z del piso anterior;
 *  - el Δaltura que reporta se mide 1.5 s después de cruzar el umbral, es
 *    decir a mitad de la subida, así que el valor depende de a qué velocidad
 *    caminó el operador;
 *  - entre eventos la Z no se mueve: queda escalonada en saltos de ~2 m.
 *
 * Este filtro separa las dos cosas. El evento de nivel sigue existiendo tal
 * cual lo pide el documento; la **coordenada** Z pasa a salir de aquí, de forma
 * continua y a resolución de decímetros.
 *
 * ## Cómo
 *
 * Filtro de Kalman de dos estados, altura y velocidad vertical:
 *
 *  - **Predicción** con la aceleración vertical (la proyección de la
 *    aceleración lineal sobre el vector gravedad, así que es vertical de verdad
 *    aunque el teléfono vaya inclinado en la mano). Aporta latencia baja: la
 *    subida se nota apenas empieza.
 *  - **Corrección** con la altitud barométrica. El barómetro es la única
 *    referencia absoluta que hay bajo techo, y es quien impide que la doble
 *    integración de la aceleración derive sin control.
 *  - **ZUPT** (*zero velocity update*): estando quieto, la velocidad vertical
 *    es cero por definición. Imponerlo como pseudo-medición mata la deriva del
 *    integrador y permite además estimar el sesgo del acelerómetro.
 *
 * Es el mismo reparto de papeles que ya usa [HeadingFusion] para el rumbo:
 * el sensor inercial pone la respuesta rápida, el sensor absoluto pone la
 * verdad a largo plazo.
 */
class AltitudeFusion {

    data class Config(
        /** Desviación típica de la altitud barométrica ya filtrada. (m) */
        var sigmaBarometro: Double = 0.35,
        /** Ruido de proceso: incertidumbre de la aceleración vertical. (m/s²) */
        var sigmaAceleracion: Double = 0.45,
        /**
         * Paseo aleatorio de la propia altura. (m/√s)
         *
         * Modela la deriva barométrica por cambio de tiempo, y de paso impide
         * que el filtro se vuelva sordo: sin este término la covarianza baja
         * indefinidamente a base de correcciones, la ganancia de Kalman tiende
         * a cero y el filtro termina ignorando al barómetro — justo el fallo
         * que haría que una subida real no se viera nunca.
         */
        var sigmaDeriva: Double = 0.05,
        /** Rigidez del ZUPT: cuán firme es "la velocidad vertical es 0". (m/s) */
        var sigmaQuietud: Double = 0.02,
        /** Por debajo de esta aceleración vertical RMS se considera quieto. (m/s²) */
        var umbralQuietud: Double = 0.45,
        /**
         * Tasa barométrica por encima de la cual NO se aplica ZUPT. (m/s)
         *
         * La quietud no puede decidirse sólo con el acelerómetro: en un
         * ascensor o en una escalera mecánica la velocidad es constante, o sea
         * que la aceleración es cero y el acelerómetro declara "quieto"
         * mientras el usuario sube de verdad. Imponer ahí velocidad vertical
         * nula congelaría la altura en pleno ascenso. El barómetro es quien
         * desmiente esa quietud falsa.
         */
        var umbralTasaBarometrica: Double = 0.08,
        /** Ventana sobre la que se mide la quietud del acelerómetro. (s) */
        var ventanaQuietud: Double = 0.7,
        /**
         * Ventana sobre la que se estima la tasa barométrica. (s)
         *
         * Más larga que la del acelerómetro a propósito: la pendiente se mide
         * por mínimos cuadrados y su error cae con la raíz del número de
         * muestras y con el brazo temporal. Sobre 0.7 s el ruido del barómetro
         * daba pendientes aparentes de varios decímetros por segundo y el
         * umbral no discriminaba nada. El retardo que introduce, en torno a un
         * segundo, es asumible: lo único que decide es si conviene aplicar el
         * ZUPT, y el barómetro corrige igual.
         */
        var ventanaTasaBarometrica: Double = 2.0,
        /** Ventana de la mediana con que se congela la Z de un punto. (s) */
        var ventanaEstable: Double = 1.5,
        /** Velocidad vertical por encima de la cual se declara cambio de nivel. (m/s) */
        var umbralMovimiento: Double = 0.18,
    )

    var config = Config()

    /** Altura relativa al origen de la zona. (m) */
    var altitud: Double = 0.0
        private set

    /** Velocidad vertical estimada. Positiva hacia arriba. (m/s) */
    var velocidadVertical: Double = 0.0
        private set

    /** Incertidumbre 1σ de la altura. (m) */
    val incertidumbre: Double get() = sqrt(p00.coerceAtLeast(0.0))

    /** ¿El usuario está subiendo o bajando ahora mismo? */
    val enMovimientoVertical: Boolean
        get() = abs(velocidadVertical) > config.umbralMovimiento

    /** ¿El acelerómetro dice que el usuario está quieto? */
    var quieto: Boolean = false
        private set

    /** Sesgo estimado del acelerómetro vertical. (m/s²) */
    var sesgoAceleracion: Double = 0.0
        private set

    /**
     * Corrección acumulada del barómetro respecto de su referencia inicial.
     *
     * Absorbe la deriva meteorológica: la presión atmosférica se mueve del
     * orden de 1 hPa por hora, que son unos 8 m de altitud aparente. En una
     * sesión de mapeo de media hora eso basta para inventar un piso entero, y
     * se corrige cada vez que el operador ancla sobre un punto conocido.
     */
    var sesgoBarometro: Double = 0.0
        private set

    /**
     * Altura del punto donde se reinició la referencia barométrica.
     *
     * En el mapeo siempre es 0 (se arranca en el origen de la zona), pero al
     * navegar se arranca en la puerta por la que se entra, que puede estar a
     * otra altura. El barómetro mide desnivel **desde** ahí, así que hay que
     * sumárselo.
     */
    private var alturaInicial: Double = 0.0

    // --- Covarianza P (simétrica): [[p00, p01], [p01, p11]]
    private var p00 = 1.0
    private var p01 = 0.0
    private var p11 = 0.1

    private var ultimoTimestamp: Double? = null
    private var inicializado = false

    /** Ventana (t, aceleración vertical) para el detector de quietud. */
    private val ventanaAcel = ArrayDeque<Pair<Double, Double>>()

    /** Ventana (t, altura) para [alturaEstable]. */
    private val ventanaAltura = ArrayDeque<Pair<Double, Double>>()

    /** Ventana (t, medida barométrica) para desmentir la quietud falsa. */
    private val ventanaBaro = ArrayDeque<Pair<Double, Double>>()

    /** Tasa de cambio del barómetro en la ventana reciente. (m/s) */
    private var tasaBaro = 0.0

    fun reset(altitudInicial: Double = 0.0) {
        altitud = altitudInicial
        alturaInicial = altitudInicial
        velocidadVertical = 0.0
        sesgoAceleracion = 0.0
        sesgoBarometro = 0.0
        p00 = 1.0
        p01 = 0.0
        p11 = 0.1
        ultimoTimestamp = null
        inicializado = false
        quieto = false
        tasaBaro = 0.0
        ventanaAcel.clear()
        ventanaAltura.clear()
        ventanaBaro.clear()
    }

    /**
     * Predicción con la aceleración vertical, en el hilo de sensores y a tasa
     * completa.
     *
     * @param aVertical componente vertical de la aceleración lineal, positiva
     *   hacia arriba, ya sin gravedad. (m/s²)
     */
    fun procesarAceleracion(aVertical: Double, timestamp: Double) {
        val anterior = ultimoTimestamp
        ultimoTimestamp = timestamp
        if (anterior == null) return
        val dt = timestamp - anterior
        // Muestras repetidas o huecos largos (pantalla apagada) no se integran.
        if (dt <= 0.0 || dt > 0.5) return

        actualizarQuietud(aVertical, timestamp)

        val a = aVertical - sesgoAceleracion

        // --- Predicción: h += v·dt + ½·a·dt², v += a·dt
        altitud += velocidadVertical * dt + 0.5 * a * dt * dt
        velocidadVertical += a * dt

        // P = F·P·Fᵀ + Q, con F = [[1, dt], [0, 1]] y Q el ruido de un impulso
        // de aceleración G·Gᵀ·σ², G = [½dt², dt].
        val nuevo00 = p00 + dt * (2 * p01 + dt * p11)
        val nuevo01 = p01 + dt * p11
        val q = config.sigmaAceleracion * config.sigmaAceleracion
        val g0 = 0.5 * dt * dt
        val deriva = config.sigmaDeriva * config.sigmaDeriva * dt
        p00 = nuevo00 + q * g0 * g0 + deriva
        p01 = nuevo01 + q * g0 * dt
        p11 = p11 + q * dt * dt

        if (quieto) corregirQuietud()

        recordarAltura(timestamp)
    }

    /**
     * Corrección con una lectura del barómetro, ya convertida a metros y
     * relativa a la presión de referencia de la zona.
     */
    fun procesarBarometro(altitudBarometrica: Double, timestamp: Double) {
        val medida = altitudBarometrica - sesgoBarometro + alturaInicial
        actualizarTasaBaro(medida, timestamp)

        if (!inicializado) {
            // La primera lectura fija el arranque en vez de arrastrar al filtro
            // desde cero durante varios segundos.
            altitud = medida
            velocidadVertical = 0.0
            p00 = config.sigmaBarometro * config.sigmaBarometro
            p01 = 0.0
            p11 = 0.1
            inicializado = true
            recordarAltura(timestamp)
            return
        }

        // --- Corrección escalar con H = [1, 0].
        val r = config.sigmaBarometro * config.sigmaBarometro
        val s = p00 + r
        if (s <= 0.0) return
        val k0 = p00 / s
        val k1 = p01 / s
        val innovacion = medida - altitud

        altitud += k0 * innovacion
        velocidadVertical += k1 * innovacion

        val nuevo00 = (1 - k0) * p00
        val nuevo01 = (1 - k0) * p01
        p11 -= k1 * p01
        p00 = nuevo00
        p01 = nuevo01
        sanear()

        recordarAltura(timestamp)
    }

    /**
     * Red de seguridad numérica.
     *
     * Una covarianza escrita a mano acumula error de redondeo y puede perder la
     * positividad; a partir de ahí la ganancia de Kalman se va a valores
     * absurdos y el estado termina en NaN, que en la pantalla se vería como una
     * Z en blanco sin explicación. Más barato acotarla en cada paso.
     */
    private fun sanear() {
        if (!p00.isFinite() || !p01.isFinite() || !p11.isFinite()) {
            p00 = config.sigmaBarometro * config.sigmaBarometro
            p01 = 0.0
            p11 = 0.1
            return
        }
        p00 = p00.coerceIn(1e-9, 1e4)
        p11 = p11.coerceIn(1e-9, 1e4)
        // Correlación acotada: |p01| <= sqrt(p00·p11).
        val maximo = sqrt(p00 * p11)
        p01 = p01.coerceIn(-maximo, maximo)
        if (!altitud.isFinite() || !velocidadVertical.isFinite()) {
            altitud = 0.0
            velocidadVertical = 0.0
        }
    }

    /**
     * Ancla la altura sobre un punto de altura conocida.
     *
     * Además de mover el estado, reajusta [sesgoBarometro] para que las
     * siguientes lecturas del barómetro sean coherentes con el anclaje; si no,
     * el filtro volvería a arrastrar la altura hacia el valor derivado en pocos
     * segundos.
     *
     * @param alturaBarometricaActual última altitud cruda del barómetro, la
     *   misma escala que recibe [procesarBarometro].
     */
    fun anclarA(alturaConocida: Double, alturaBarometricaActual: Double?) {
        if (alturaBarometricaActual != null && alturaBarometricaActual.isFinite()) {
            sesgoBarometro = alturaBarometricaActual + alturaInicial - alturaConocida
        }
        altitud = alturaConocida
        velocidadVertical = 0.0
        p00 = config.sigmaBarometro * config.sigmaBarometro
        p01 = 0.0
        // Las medidas guardadas quedaron en la escala del sesgo viejo: dejarlas
        // fabricaría una tasa barométrica falsa justo después de anclar.
        ventanaAltura.clear()
        ventanaBaro.clear()
        tasaBaro = 0.0
        inicializado = true
    }

    /**
     * Altura consolidada para guardar en un punto: mediana de la ventana
     * reciente.
     *
     * Un punto del grafo no debería heredar el ruido del instante exacto en que
     * se pulsó el botón; la mediana descarta además el pico si justo en ese
     * momento se abrió una puerta.
     */
    fun alturaEstable(): Double {
        if (ventanaAltura.isEmpty()) return altitud
        val valores = ventanaAltura.map { it.second }.sorted()
        val n = valores.size
        return if (n % 2 == 1) valores[n / 2] else (valores[n / 2 - 1] + valores[n / 2]) / 2
    }

    /** ¿La altura lleva la ventana entera sin moverse? Útil para avisar en la UI. */
    fun alturaAsentada(): Boolean {
        if (ventanaAltura.size < 3) return false
        val valores = ventanaAltura.map { it.second }
        return (valores.max() - valores.min()) < 0.35 && !enMovimientoVertical
    }

    // ---------- Interno ----------

    /** Pseudo-medición "v = 0" con H = [0, 1]. */
    private fun corregirQuietud() {
        val r = config.sigmaQuietud * config.sigmaQuietud
        val s = p11 + r
        if (s <= 0.0) return
        val k0 = p01 / s
        val k1 = p11 / s
        val innovacion = -velocidadVertical

        altitud += k0 * innovacion
        velocidadVertical += k1 * innovacion

        // P' = (I − K·H)·P con H = [0, 1]:
        //   p00' = p00 − k0·p01,  p01' = p01 − k0·p11,  p11' = (1 − k1)·p11
        val nuevo00 = p00 - k0 * p01
        val nuevo01 = p01 - k0 * p11
        p11 = (1 - k1) * p11
        p00 = nuevo00
        p01 = nuevo01
        sanear()
    }

    private fun actualizarQuietud(aVertical: Double, timestamp: Double) {
        ventanaAcel.addLast(timestamp to aVertical)
        while (ventanaAcel.isNotEmpty() && timestamp - ventanaAcel.first().first > config.ventanaQuietud) {
            ventanaAcel.removeFirst()
        }
        if (ventanaAcel.size < 5) return

        val rms = sqrt(ventanaAcel.sumOf { it.second * it.second } / ventanaAcel.size)
        // Doble condición: ni el acelerómetro ni el barómetro deben ver
        // movimiento. Basta el segundo para descartar el ascensor.
        quieto = rms < config.umbralQuietud && abs(tasaBaro) < config.umbralTasaBarometrica

        // Estando quieto, la media de la aceleración vertical es el sesgo.
        if (quieto) {
            val media = ventanaAcel.sumOf { it.second } / ventanaAcel.size
            sesgoAceleracion += 0.02 * (media - sesgoAceleracion)
        }
    }

    /** Pendiente de la altitud barométrica por mínimos cuadrados. (m/s) */
    private fun actualizarTasaBaro(medida: Double, timestamp: Double) {
        ventanaBaro.addLast(timestamp to medida)
        while (ventanaBaro.isNotEmpty() &&
            timestamp - ventanaBaro.first().first > config.ventanaTasaBarometrica
        ) {
            ventanaBaro.removeFirst()
        }

        val n = ventanaBaro.size
        if (n < 4 || timestamp - ventanaBaro.first().first < 0.5) return

        val mediaT = ventanaBaro.sumOf { it.first } / n
        val mediaY = ventanaBaro.sumOf { it.second } / n
        var sxy = 0.0
        var sxx = 0.0
        for ((t, y) in ventanaBaro) {
            val dt = t - mediaT
            sxy += dt * (y - mediaY)
            sxx += dt * dt
        }
        if (sxx > 1e-6) tasaBaro = sxy / sxx
    }

    private fun recordarAltura(timestamp: Double) {
        ventanaAltura.addLast(timestamp to altitud)
        while (ventanaAltura.isNotEmpty() && timestamp - ventanaAltura.first().first > config.ventanaEstable) {
            ventanaAltura.removeFirst()
        }
    }
}
