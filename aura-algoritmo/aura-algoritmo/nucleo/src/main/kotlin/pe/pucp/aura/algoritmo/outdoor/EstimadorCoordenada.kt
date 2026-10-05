package pe.pucp.aura.algoritmo.outdoor

import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.sqrt

/**
 * Estimador de la coordenada de un establecimiento a partir de varias lecturas
 * GNSS.
 *
 * Un solo fix **no** es la coordenada de una estación: es dónde creyó estar el
 * receptor durante un segundo. En vía urbana el error típico está dominado por
 * multitrayecto (rebotes contra fachadas) y llega a decenas de metros, y el
 * primer fix tras encender el receptor suele ser el peor de toda la sesión.
 * Para registrar un nodo del grafo — que después alimenta geofences de 300 m y
 * 50 m — hace falta promediar.
 *
 * El procedimiento es el habitual en levantamiento de puntos por GNSS:
 *
 *  1. se descartan los fixes cuya precisión declarada es peor que un umbral;
 *  2. se proyectan a un plano tangente local en metros (ver [Geo.aMetros]);
 *  3. se promedian ponderando por 1/σ², de modo que un fix de ±5 m pesa cien
 *     veces más que uno de ±50 m;
 *  4. se descartan los atípicos (los saltos por multitrayecto) y se recalcula;
 *  5. se reporta una precisión estimada **conservadora** (ver [Estimacion]).
 */
class EstimadorCoordenada(var config: Config = Config()) {

    data class Config(
        /** Fixes peores que esto ni se consideran. (m) */
        var precisionMaximaAceptada: Double = 50.0,
        /** Cuántas lecturas hacen falta antes de dar una estimación por buena. */
        var muestrasMinimas: Int = 8,
        /** Tope de lecturas conservadas; más allá no mejora y gasta batería. */
        var muestrasMaximas: Int = 180,
        /** Precisión a la que se considera cumplida la captura. (m) */
        var precisionObjetivo: Double = 8.0,
        /** Cuántas desviaciones típicas admite un fix antes de ser atípico. */
        var factorAtipico: Double = 2.5,
    )

    data class Muestra(
        val lat: Double,
        val lng: Double,
        /** Precisión horizontal declarada por el receptor. (m) */
        val precision: Double,
        val tiempoMs: Long,
    )

    data class Estimacion(
        val lat: Double,
        val lng: Double,
        /**
         * Precisión estimada del promedio. (m)
         *
         * No es el error estándar puro: los errores del GNSS están
         * correlacionados en el tiempo (la misma geometría de satélites y el
         * mismo multitrayecto durante minutos), así que promediar **no** los
         * reduce con √n como si fueran independientes. Se reporta por eso el
         * mayor entre el error estándar y la mitad de la mejor precisión
         * individual: un número que no promete más de lo que el receptor puede
         * dar.
         */
        val precisionM: Double,
        /** Lecturas que entraron en el promedio. */
        val muestras: Int,
        /** Lecturas descartadas por atípicas. */
        val descartadas: Int,
        /** Dispersión (RMS) de las lecturas alrededor del centroide. (m) */
        val dispersionM: Double,
    )

    private val muestras = ArrayDeque<Muestra>()

    /** Lecturas rechazadas de entrada por precisión insuficiente. */
    var rechazadas: Int = 0
        private set

    val total: Int get() = muestras.size

    /** La mejor precisión individual vista, para mostrarla en vivo. */
    val mejorPrecision: Double?
        get() = muestras.minOfOrNull { it.precision }

    fun reset() {
        muestras.clear()
        rechazadas = 0
    }

    /**
     * Incorpora una lectura. Devuelve false si se descartó por precisión
     * insuficiente — útil para avisar en pantalla que el cielo está tapado.
     */
    fun agregar(lat: Double, lng: Double, precision: Double, tiempoMs: Long): Boolean {
        if (!precision.isFinite() || precision <= 0 || precision > config.precisionMaximaAceptada) {
            rechazadas++
            return false
        }
        muestras.addLast(Muestra(lat, lng, precision, tiempoMs))
        while (muestras.size > config.muestrasMaximas) muestras.removeFirst()
        return true
    }

    /** ¿Ya hay lecturas suficientes y con la precisión buscada? */
    fun suficiente(): Boolean {
        val e = estimar() ?: return false
        return e.muestras >= config.muestrasMinimas && e.precisionM <= config.precisionObjetivo
    }

    /** Coordenada promediada, o null si todavía no hay ninguna lectura válida. */
    fun estimar(): Estimacion? {
        if (muestras.isEmpty()) return null

        val lat0 = muestras.first().lat
        val lng0 = muestras.first().lng
        val puntos = muestras.map { m ->
            val (este, norte) = Geo.aMetros(lat0, lng0, m.lat, m.lng)
            Triple(este, norte, 1.0 / (m.precision * m.precision))
        }

        var (centroEste, centroNorte) = centroide(puntos)
        var usados = puntos
        var descartadas = 0

        // Una pasada de rechazo de atípicos: el multitrayecto produce saltos
        // aislados de decenas de metros que, sin quitarlos, arrastran la media.
        val dispersionInicial = dispersion(puntos, centroEste, centroNorte)
        if (puntos.size >= config.muestrasMinimas && dispersionInicial > 0.0) {
            val limite = config.factorAtipico * dispersionInicial
            val filtrados = puntos.filter { hypot(it.first - centroEste, it.second - centroNorte) <= limite }
            if (filtrados.size >= config.muestrasMinimas) {
                descartadas = puntos.size - filtrados.size
                usados = filtrados
                val nuevo = centroide(filtrados)
                centroEste = nuevo.first
                centroNorte = nuevo.second
            }
        }

        val disp = dispersion(usados, centroEste, centroNorte)
        // Tamaño de muestra efectivo de Kish: con pesos muy desiguales, veinte
        // lecturas de las cuales una domina valen, en la práctica, por una.
        val sumaPesos = usados.sumOf { it.third }
        val sumaPesos2 = usados.sumOf { it.third * it.third }
        val nEfectivo = if (sumaPesos2 > 0) (sumaPesos * sumaPesos) / sumaPesos2 else 1.0

        val errorEstandar = if (nEfectivo > 1) disp / sqrt(nEfectivo) else disp
        val mejor = muestras.minOf { it.precision }
        val precision = max(errorEstandar, mejor * 0.5)

        val (lat, lng) = Geo.aGrados(lat0, lng0, centroEste, centroNorte)
        return Estimacion(
            lat = lat,
            lng = lng,
            precisionM = precision,
            muestras = usados.size,
            descartadas = descartadas,
            dispersionM = disp,
        )
    }

    private fun centroide(puntos: List<Triple<Double, Double, Double>>): Pair<Double, Double> {
        val peso = puntos.sumOf { it.third }
        if (peso <= 0.0) return 0.0 to 0.0
        return puntos.sumOf { it.first * it.third } / peso to puntos.sumOf { it.second * it.third } / peso
    }

    private fun dispersion(
        puntos: List<Triple<Double, Double, Double>>,
        este: Double,
        norte: Double,
    ): Double {
        if (puntos.isEmpty()) return 0.0
        val peso = puntos.sumOf { it.third }
        if (peso <= 0.0) return 0.0
        val varianza = puntos.sumOf { p ->
            val d = hypot(p.first - este, p.second - norte)
            d * d * p.third
        } / peso
        return sqrt(varianza)
    }
}
