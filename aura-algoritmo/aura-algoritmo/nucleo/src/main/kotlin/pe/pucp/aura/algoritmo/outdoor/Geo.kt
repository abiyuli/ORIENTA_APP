package pe.pucp.aura.algoritmo.outdoor

import kotlin.math.asin
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Geodesia del módulo outdoor (PDF "Monitoreo de Trayecto e Interconexión de
 * estaciones", §3.2.1): distancia entre el usuario y el nodo georreferenciado
 * de una estación, y el temporizador de muestreo adaptativo de §3.2.2.
 *
 * Kotlin puro y sin dependencias de Android, igual que el resto de `fusion`,
 * para poder verificarlo en la JVM contra distancias conocidas.
 */
object Geo {

    /** Radio medio terrestre (IUGG). A escala de una ciudad la esfera basta. */
    const val RADIO_TIERRA_M = 6_371_008.8

    /**
     * Distancia sobre la superficie entre dos coordenadas, en metros.
     * Es la `calcular_haversine` del pseudocódigo del PDF.
     */
    fun haversine(latA: Double, lngA: Double, latB: Double, lngB: Double): Double {
        val phiA = Math.toRadians(latA)
        val phiB = Math.toRadians(latB)
        val dPhi = Math.toRadians(latB - latA)
        val dLambda = Math.toRadians(lngB - lngA)
        val h = sin(dPhi / 2).pow(2) + cos(phiA) * cos(phiB) * sin(dLambda / 2).pow(2)
        // asin acotado: con h ligeramente > 1 por redondeo, sqrt daría NaN.
        return 2 * RADIO_TIERRA_M * asin(min(1.0, sqrt(h)))
    }

    /** Rumbo inicial de A hacia B, en grados (0 = norte, horario). */
    fun rumboInicial(latA: Double, lngA: Double, latB: Double, lngB: Double): Double {
        val phiA = Math.toRadians(latA)
        val phiB = Math.toRadians(latB)
        val dLambda = Math.toRadians(lngB - lngA)
        val y = sin(dLambda) * cos(phiB)
        val x = cos(phiA) * sin(phiB) - sin(phiA) * cos(phiB) * cos(dLambda)
        return (Math.toDegrees(atan2(y, x)) + 360) % 360
    }

    /**
     * Plano tangente local (ENU) centrado en (lat0, lng0): convierte una
     * coordenada a metros este/norte.
     *
     * Promediar latitudes y longitudes en grados deforma la media cuando el
     * meridiano se acorta con el coseno de la latitud; proyectando primero a
     * metros el promedio es el centroide real. A la escala de un
     * establecimiento (decenas de metros) la aproximación plana es exacta a
     * nivel de milímetros.
     */
    fun aMetros(lat0: Double, lng0: Double, lat: Double, lng: Double): Pair<Double, Double> {
        val este = Math.toRadians(lng - lng0) * cos(Math.toRadians(lat0)) * RADIO_TIERRA_M
        val norte = Math.toRadians(lat - lat0) * RADIO_TIERRA_M
        return este to norte
    }

    /** Inversa de [aMetros]. */
    fun aGrados(lat0: Double, lng0: Double, este: Double, norte: Double): Pair<Double, Double> {
        val lat = lat0 + Math.toDegrees(norte / RADIO_TIERRA_M)
        val lng = lng0 + Math.toDegrees(este / (RADIO_TIERRA_M * cos(Math.toRadians(lat0))))
        return lat to lng
    }

    /**
     * Temporizador de muestreo adaptativo del PDF §3.2.2: espaciado lejos de la
     * meta, continuo en la fase de llegada. Se expresa en milisegundos porque
     * es lo que pide `LocationManager.requestLocationUpdates`.
     */
    fun intervaloMuestreoMs(distanciaM: Double): Long = when {
        distanciaM > 1000.0 -> 10_000L
        distanciaM > 300.0 -> 3_000L
        else -> 1_000L
    }
}
