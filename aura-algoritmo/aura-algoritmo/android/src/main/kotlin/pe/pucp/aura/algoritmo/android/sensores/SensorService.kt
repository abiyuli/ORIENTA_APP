package pe.pucp.aura.algoritmo.android.sensores

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Handler
import android.os.HandlerThread
import android.util.Log
import pe.pucp.aura.algoritmo.comun.Vector3
import pe.pucp.aura.algoritmo.indoor.MotorInercial

/**
 * Envoltura de `SensorManager`.
 *
 * Sensores usados y por qué (equipo de referencia: Galaxy S24):
 *
 * | Sensor                        | Para qué                                        |
 * |-------------------------------|-------------------------------------------------|
 * | TYPE_LINEAR_ACCELERATION      | detección de pasos; Android ya le quitó la gravedad |
 * | TYPE_GRAVITY                  | compensar la inclinación en la solución por gestos |
 * | TYPE_GYROSCOPE                | integrador de rumbo (θ_g)                       |
 * | TYPE_MAGNETIC_FIELD           | solución por gestos (θ_a) del PDF               |
 * | TYPE_ROTATION_VECTOR          | rumbo ya fusionado por Android, como referencia |
 * | TYPE_PRESSURE                 | detector de cambio de piso (barómetro)          |
 * | TYPE_STEP_DETECTOR            | pasos por hardware, un evento por pisada        |
 *
 * Las muestras se entregan en un hilo propio (`HandlerThread`), no en el
 * principal: a 50 Hz, procesar el pipeline en el hilo de UI la trabaría.
 */
class SensorService(context: Context) {

    /** Qué sensores existen realmente en este equipo. */
    data class Disponibilidad(
        val aceleracionLineal: Boolean = false,
        val gravedad: Boolean = false,
        val giroscopio: Boolean = false,
        val magnetometro: Boolean = false,
        val rotationVector: Boolean = false,
        val barometro: Boolean = false,
        val detectorDePasos: Boolean = false,
    ) {
        val faltantesCriticos: List<String>
            get() = buildList {
                if (!aceleracionLineal) add("acelerómetro lineal")
                if (!giroscopio) add("giroscopio")
                if (!magnetometro) add("magnetómetro")
            }
    }

    private val sensorManager = context.getSystemService(Context.SENSOR_SERVICE) as SensorManager

    private val acelLineal = sensorManager.getDefaultSensor(Sensor.TYPE_LINEAR_ACCELERATION)
    private val gravedad = sensorManager.getDefaultSensor(Sensor.TYPE_GRAVITY)
    private val giroscopio = sensorManager.getDefaultSensor(Sensor.TYPE_GYROSCOPE)
    private val magnetometro = sensorManager.getDefaultSensor(Sensor.TYPE_MAGNETIC_FIELD)
    private val rotationVector = sensorManager.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR)
    private val barometro = sensorManager.getDefaultSensor(Sensor.TYPE_PRESSURE)
    private val detectorPasos = sensorManager.getDefaultSensor(Sensor.TYPE_STEP_DETECTOR)

    val disponibilidad = Disponibilidad(
        aceleracionLineal = acelLineal != null,
        gravedad = gravedad != null,
        giroscopio = giroscopio != null,
        magnetometro = magnetometro != null,
        rotationVector = rotationVector != null,
        barometro = barometro != null,
        detectorDePasos = detectorPasos != null,
    )

    /**
     * Se llama en CADA muestra del acelerómetro lineal, en el hilo de sensores,
     * con el tipo que consume [MotorInercial]: los algoritmos nunca ven tipos
     * de Android.
     */
    var onMuestra: ((MotorInercial.Muestra) -> Unit)? = null

    /** Altitud relativa en metros, derivada del barómetro. */
    var onAltitud: ((altitudMetros: Double, timestamp: Double) -> Unit)? = null

    /** Un evento por pisada, reportado por el hardware (TYPE_STEP_DETECTOR). */
    var onPasoHardware: ((timestamp: Double) -> Unit)? = null

    var activo = false
        private set

    private var hilo: HandlerThread? = null
    private var handler: Handler? = null

    // Últimos valores conocidos de cada sensor. Sólo se tocan en el hilo de sensores.
    private var ultimaGravedad = Vector3(0.0, 0.0, 9.81)
    private var ultimoGiro = Vector3.ZERO
    private var ultimoCampo: Vector3? = null
    private var ultimoRumboSistema = 0.0
    private var precisionMagnetica = SensorManager.SENSOR_STATUS_UNRELIABLE

    // --- Cadena de filtrado del barómetro.
    //
    // La presión cruda de un teléfono trae picos de varias décimas de hPa (una
    // puerta que se abre, el aire acondicionado, el propio viento): en metros
    // eso son saltos de un par de metros, indistinguibles de medio piso. Se
    // filtra en dos pasos, mediana y luego media exponencial, antes de
    // convertir a altitud.
    private val ventanaPresion = ArrayDeque<Float>()

    /**
     * Protege la cadena de presión. La referencia se reinicia desde la UI (al
     * fijar un origen o entrar a una estación) mientras el hilo de sensores la
     * está usando.
     */
    private val cerrojoPresion = Any()
    private var presionSuavizada: Double? = null

    /**
     * Presión de referencia de la zona, el cero del eje Z.
     *
     * Se calcula con la mediana de las primeras lecturas, no con la primera a
     * secas: una sola muestra ruidosa desplazaría el origen de la zona un par
     * de metros, y todos los puntos del mapa heredarían ese error.
     */
    private var presionReferencia: Double? = null
    private val muestrasReferencia = mutableListOf<Float>()

    /** Última altitud relativa entregada, para poder anclar contra ella. */
    @Volatile
    var ultimaAltitudBarometrica: Double? = null
        private set

    // Promedio por bloques de la aceleración lineal (anti-aliasing).
    private var sumaX = 0.0
    private var sumaY = 0.0
    private var sumaZ = 0.0
    private var nBloque = 0
    private var inicioBloque: Double? = null
    @Volatile private var periodoSalida = 1.0 / 50

    private val listener = object : SensorEventListener {

        override fun onSensorChanged(event: SensorEvent) {
            // SensorEvent.timestamp viene en nanosegundos desde el arranque.
            val t = event.timestamp / 1_000_000_000.0

            when (event.sensor.type) {
                Sensor.TYPE_GRAVITY ->
                    ultimaGravedad = Vector3(event.values[0].toDouble(), event.values[1].toDouble(), event.values[2].toDouble())

                Sensor.TYPE_GYROSCOPE ->
                    ultimoGiro = Vector3(event.values[0].toDouble(), event.values[1].toDouble(), event.values[2].toDouble())

                Sensor.TYPE_MAGNETIC_FIELD ->
                    ultimoCampo = Vector3(event.values[0].toDouble(), event.values[1].toDouble(), event.values[2].toDouble())

                Sensor.TYPE_ROTATION_VECTOR -> {
                    val matriz = FloatArray(9)
                    SensorManager.getRotationMatrixFromVector(matriz, event.values)
                    val orientacion = FloatArray(3)
                    SensorManager.getOrientation(matriz, orientacion)
                    // orientacion[0] = azimut en radianes, 0 = norte magnético.
                    ultimoRumboSistema = (Math.toDegrees(orientacion[0].toDouble()) + 360) % 360
                }

                Sensor.TYPE_PRESSURE -> procesarPresion(event.values[0], t)

                Sensor.TYPE_STEP_DETECTOR -> onPasoHardware?.invoke(t)

                Sensor.TYPE_LINEAR_ACCELERATION -> {
                    // Este es el sensor que marca el ritmo del pipeline. Se lee
                    // más rápido (FRECUENCIA_ACEL_HZ) y se promedia por bloques
                    // hasta el ritmo pedido: filtrar ANTES de diezmar (↓M). Sin
                    // esto, la vibración del bus por encima de 25 Hz se "dobla"
                    // a < 1 Hz, justo donde se detectan los pisos. Mismo método
                    // que la opción "average" de Phyphox.
                    sumaX += event.values[0]; sumaY += event.values[1]; sumaZ += event.values[2]
                    nBloque++
                    val inicio = inicioBloque ?: t.also { inicioBloque = it }
                    if (t - inicio + 1e-4 < periodoSalida) return
                    val lineal = Vector3(sumaX / nBloque, sumaY / nBloque, sumaZ / nBloque)
                    sumaX = 0.0; sumaY = 0.0; sumaZ = 0.0; nBloque = 0
                    inicioBloque = null
                    onMuestra?.invoke(
                        MotorInercial.Muestra(
                            timestamp = t,
                            aceleracionLineal = lineal,
                            gravedad = ultimaGravedad,
                            giroscopio = ultimoGiro,
                            campoMagnetico = ultimoCampo,
                            magnetometroNoCalibrado =
                                precisionMagnetica == SensorManager.SENSOR_STATUS_UNRELIABLE ||
                                    precisionMagnetica == SensorManager.SENSOR_STATUS_ACCURACY_LOW,
                            rumboSistema = ultimoRumboSistema,
                        )
                    )
                }
            }
        }

        /**
         * Mediana + media exponencial sobre la presión, y conversión a metros
         * relativos a la referencia de la zona.
         */
        private fun procesarPresion(presion: Float, t: Double) {
            if (!presion.isFinite() || presion <= 0f) return
            // El cálculo va bajo el cerrojo de la cadena de presión; el aviso
            // hacia afuera, fuera de él. Quien escucha puede tener su propio
            // cerrojo y llamar desde ahí a reiniciarReferenciaBarometrica():
            // avisar con el cerrojo tomado sería un interbloqueo servido.
            val altitud = synchronized(cerrojoPresion) { altitudRelativa(presion) } ?: return
            ultimaAltitudBarometrica = altitud
            onAltitud?.invoke(altitud, t)
        }

        /** Devuelve la altitud relativa, o null mientras se consolida la referencia. */
        private fun altitudRelativa(presion: Float): Double? {
            ventanaPresion.addLast(presion)
            while (ventanaPresion.size > VENTANA_MEDIANA) ventanaPresion.removeFirst()
            val ordenada = ventanaPresion.sorted()
            val mediana = ordenada[ordenada.size / 2]

            // Media exponencial de ~0.5 s a la tasa a la que entrega el sensor.
            val suave = presionSuavizada?.let { it + ALFA_EMA * (mediana - it) } ?: mediana.toDouble()
            presionSuavizada = suave

            // La referencia se consolida con las primeras lecturas y después no
            // se vuelve a tocar hasta que se fije un origen nuevo.
            var referencia = presionReferencia
            if (referencia == null) {
                muestrasReferencia += presion
                if (muestrasReferencia.size < MUESTRAS_REFERENCIA) return null
                referencia = muestrasReferencia.sorted()[muestrasReferencia.size / 2].toDouble()
                presionReferencia = referencia
                muestrasReferencia.clear()
            }

            // Diferencia de altitudes absolutas = desnivel relativo, sin
            // depender de la presión real a nivel del mar.
            val altitud = SensorManager.getAltitude(
                SensorManager.PRESSURE_STANDARD_ATMOSPHERE, suave.toFloat(),
            ) - SensorManager.getAltitude(
                SensorManager.PRESSURE_STANDARD_ATMOSPHERE, referencia.toFloat(),
            )
            return altitud.toDouble()
        }

        override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {
            if (sensor?.type == Sensor.TYPE_MAGNETIC_FIELD) {
                precisionMagnetica = accuracy
                if (accuracy == SensorManager.SENSOR_STATUS_UNRELIABLE) {
                    Log.w(TAG, "Magnetómetro sin calibrar: mover el equipo en ocho.")
                }
            }
        }
    }

    /**
     * Enciende los sensores.
     *
     * @param frecuenciaHz ritmo de muestreo pedido. Android lo trata como una
     *   sugerencia: puede entregar más rápido o más lento según el equipo.
     */
    fun iniciar(frecuenciaHz: Int = 50) {
        if (activo) return

        val hiloSensores = HandlerThread("aura-sensores").also { it.start() }
        hilo = hiloSensores
        val h = Handler(hiloSensores.looper)
        handler = h

        val periodoUs = 1_000_000 / frecuenciaHz.coerceIn(1, 200)

        // Registrar un sensor ausente simplemente no hace nada, pero se
        // comprueba igual para poder avisar en la UI de qué falta.
        listOf(gravedad, giroscopio, magnetometro, rotationVector, barometro)
            .forEach { sensor -> sensor?.let { sensorManager.registerListener(listener, it, periodoUs, h) } }

        // La aceleración se pide más rápido y se promedia hasta frecuenciaHz.
        periodoSalida = 1.0 / frecuenciaHz.coerceIn(1, 200)
        sumaX = 0.0; sumaY = 0.0; sumaZ = 0.0; nBloque = 0; inicioBloque = null
        val periodoAcelUs = 1_000_000 / maxOf(FRECUENCIA_ACEL_HZ, frecuenciaHz.coerceIn(1, 200))
        acelLineal?.let { sensorManager.registerListener(listener, it, periodoAcelUs, h) }

        // El detector de pasos es de disparo por evento: no tiene sentido pedirle
        // una frecuencia, y además exige el permiso ACTIVITY_RECOGNITION.
        detectorPasos?.let {
            sensorManager.registerListener(listener, it, SensorManager.SENSOR_DELAY_FASTEST, h)
        }

        activo = true
    }

    /**
     * Apaga los sensores. Importante para la batería: mientras haya listeners
     * registrados el hardware sigue muestreando aunque la app esté en segundo
     * plano.
     */
    fun detener() {
        if (!activo) return
        sensorManager.unregisterListener(listener)
        hilo?.quitSafely()
        hilo = null
        handler = null
        // Ojo: la referencia barométrica NO se borra aquí.
        //
        // Las pantallas apagan los sensores al salir (`onDispose`), así que
        // borrarla convertía cada cambio de pestaña en un cero nuevo del eje Z
        // mientras la posición acumulada seguía con el valor viejo: al volver a
        // Mapeo, la altura daba un salto sin que el usuario se hubiera movido.
        // Sólo se reinicia al fijar un origen.
        activo = false
    }

    /**
     * Ejecuta [bloque] en el hilo de sensores, o en el actual si no hay
     * ninguno corriendo.
     *
     * El estado de los algoritmos (PDR, filtros, ventanas) lo toca el hilo de
     * sensores 50 veces por segundo. Las acciones que nacen en la UI — fijar
     * origen, anclar, confirmar un piso — lo tocaban desde el hilo principal,
     * con lo que dos hilos escribían a la vez sobre las mismas estructuras:
     * en el mejor caso una lectura incoherente, en el peor una
     * ConcurrentModificationException al recorrer una de las ventanas.
     * Encauzarlas por aquí las serializa con el resto del procesamiento.
     */
    fun ejecutar(bloque: () -> Unit) {
        val h = handler
        if (h == null || !activo) bloque() else h.post(bloque)
    }

    /** Reinicia la referencia del barómetro (al fijar un origen nuevo). */
    fun reiniciarReferenciaBarometrica() = synchronized(cerrojoPresion) {
        presionReferencia = null
        presionSuavizada = null
        ultimaAltitudBarometrica = null
        muestrasReferencia.clear()
        ventanaPresion.clear()
    }

    private companion object {
        const val TAG = "AuraSensorService"

        /** Muestras de la mediana que descarta los picos de presión. */
        const val VENTANA_MEDIANA = 5

        /** Peso de la media exponencial posterior (~0.5 s). */
        const val ALFA_EMA = 0.15

        /** Lecturas con las que se consolida el cero del eje Z. */
        const val MUESTRAS_REFERENCIA = 20

        /**
         * Frecuencia a la que se lee la aceleración lineal antes de promediarla
         * hasta el ritmo del pipeline (200 Hz → 50 Hz = bloques de 4).
         */
        const val FRECUENCIA_ACEL_HZ = 200
    }
}
