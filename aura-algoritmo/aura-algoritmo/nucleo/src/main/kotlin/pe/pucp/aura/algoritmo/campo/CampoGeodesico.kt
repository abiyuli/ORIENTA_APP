package pe.pucp.aura.algoritmo.campo

import pe.pucp.aura.algoritmo.comun.AngleMath
import java.util.PriorityQueue
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.hypot
import kotlin.math.min
import kotlin.math.sqrt

/**
 * Distancia caminable hasta un destino, T(p), en toda el área caminable.
 *
 * Se resuelve la ecuación eikonal |∇T| = 1 con Fast Marching (Sethian, 1996)
 * sobre la rejilla de [CorredorZona]: se parte del destino con T = 0 y el frente
 * avanza en orden creciente de T. Cada celda se actualiza con el esquema
 * upwind de primer orden
 *
 *     T = (Tx + Ty + √(2h² − (Tx − Ty)²)) / 2   si |Tx − Ty| < h
 *     T = min(Tx, Ty) + h                      en otro caso,
 *
 * donde Tx y Ty son los menores valores conocidos entre las vecinas
 * comunicadas en cada eje. Los portales (escaleras, ascensores) son aristas
 * con su costo: el otro extremo recibe T + costo.
 *
 * Con T se obtiene, desde cualquier punto, la dirección que más acerca al
 * destino, u = −∇T / |∇T|, y el progreso de cada paso, ΔT. Ninguna de las dos
 * depende de que la persona esté sobre la línea de la ruta.
 */
class CampoGeodesico private constructor(
    val corredor: CorredorZona,
    private val t: Map<Int, DoubleArray>,
) {

    data class Consulta(
        /** Distancia caminable al destino. (m) Infinita si no hay camino. */
        val t: Double,
        /** Distancia desde el punto hasta el área caminable; 0 si está dentro. (m) */
        val fueraM: Double,
        /** Rumbo que más acerca al destino. (grados, 0 = norte, horario) Null si no se pudo calcular. */
        val rumbo: Double?,
        /** Centro de la celda caminable usada (la misma posición si está dentro). */
        val xCaminable: Double = Double.NaN,
        val yCaminable: Double = Double.NaN,
    ) {
        val alcanzable: Boolean get() = t.isFinite()
    }

    /**
     * T, distancia al área caminable y rumbo en (x, y) del piso [nivel].
     * Fuera del área se usa la celda caminable más cercana dentro de [radioBusqueda]
     * y T crece con la distancia hasta ella.
     */
    fun consultar(x: Double, y: Double, nivel: Int, radioBusqueda: Double = 8.0): Consulta {
        val r = corredor.niveles[nivel] ?: return Consulta(Double.POSITIVE_INFINITY, Double.POSITIVE_INFINITY, null)
        val tn = t.getValue(nivel)
        val k0 = r.celda(x, y)
        val (k, fuera) = if (k0 != null && r.caminable(k0) && tn[k0].isFinite()) {
            k0 to 0.0
        } else {
            corredor.celdaCaminableCercana(nivel, x, y, radioBusqueda)
                ?.takeIf { tn[it.first].isFinite() }
                ?: return Consulta(Double.POSITIVE_INFINITY, Double.POSITIVE_INFINITY, null)
        }
        val grad = gradiente(r, tn, k)
        // Dentro de la celda, T se extrapola con el gradiente (orden 1).
        val tk = if (fuera == 0.0 && grad != null) {
            tn[k] + grad.first * (x - r.xCentro(r.i(k))) + grad.second * (y - r.yCentro(r.j(k)))
        } else {
            tn[k] + fuera
        }
        val rumbo = grad?.let { (gx, gy) ->
            if (hypot(gx, gy) < 1e-6) null else AngleMath.normalize(Math.toDegrees(atan2(-gx, -gy)))
        }
        return Consulta(maxOf(tk, 0.0), fuera, rumbo, r.xCentro(r.i(k)), r.yCentro(r.j(k)))
    }

    /** ∂T/∂x, ∂T/∂y en la celda, con diferencias centradas o laterales entre vecinas comunicadas. */
    private fun gradiente(r: CorredorZona.Rejilla, tn: DoubleArray, k: Int): Pair<Double, Double>? {
        val i = r.i(k); val j = r.j(k)
        fun valor(ii: Int, jj: Int): Double? {
            if (ii !in 0 until r.nx || jj !in 0 until r.ny) return null
            val kk = r.indice(ii, jj)
            if (!corredor.comunicadas(r, k, kk)) return null
            return tn[kk].takeIf { it.isFinite() }
        }
        fun derivada(menos: Double?, mas: Double?): Double? = when {
            menos != null && mas != null -> (mas - menos) / (2 * r.h)
            mas != null -> (mas - tn[k]) / r.h
            menos != null -> (tn[k] - menos) / r.h
            else -> null
        }
        val gx = derivada(valor(i - 1, j), valor(i + 1, j))
        val gy = derivada(valor(i, j - 1), valor(i, j + 1))
        if (gx == null && gy == null) return null
        return (gx ?: 0.0) to (gy ?: 0.0)
    }

    companion object {

        /**
         * Campo hacia el punto (x, y) del piso [nivel]. Las celdas a menos de
         * [radioSemilla] del destino arrancan con su distancia euclídea.
         */
        fun hacia(
            corredor: CorredorZona,
            x: Double,
            y: Double,
            nivel: Int,
            radioSemilla: Double = 0.5,
        ): CampoGeodesico {
            val niveles = corredor.niveles.keys.sorted()
            val t = niveles.associateWith { DoubleArray(corredor.niveles.getValue(it).tamano) { Double.POSITIVE_INFINITY } }
            val conocida = niveles.associateWith { BooleanArray(corredor.niveles.getValue(it).tamano) }
            // Candidatos que llegan por un portal (escalera): se suman a la actualización eikonal.
            val porPortal = niveles.associateWith { DoubleArray(corredor.niveles.getValue(it).tamano) { Double.POSITIVE_INFINITY } }
            val portalesDesde = HashMap<Pair<Int, Int>, MutableList<Triple<Int, Int, Double>>>()
            corredor.portales.forEach { p ->
                portalesDesde.getOrPut(p.nivelA to p.celdaA) { mutableListOf() }.add(Triple(p.nivelB, p.celdaB, p.costo))
                portalesDesde.getOrPut(p.nivelB to p.celdaB) { mutableListOf() }.add(Triple(p.nivelA, p.celdaA, p.costo))
            }

            data class Nodo(val t: Double, val nivel: Int, val k: Int)
            val cola = PriorityQueue<Nodo>(compareBy { it.t })

            // Semillas.
            val r0 = corredor.niveles[nivel]
            if (r0 != null) {
                val tn = t.getValue(nivel)
                var sembradas = 0
                val radio = maxOf(radioSemilla, r0.h)
                val i0 = ((x - radio - r0.x0) / r0.h).toInt().coerceIn(0, r0.nx - 1)
                val i1 = ((x + radio - r0.x0) / r0.h).toInt().coerceIn(0, r0.nx - 1)
                val j0 = ((y - radio - r0.y0) / r0.h).toInt().coerceIn(0, r0.ny - 1)
                val j1 = ((y + radio - r0.y0) / r0.h).toInt().coerceIn(0, r0.ny - 1)
                for (j in j0..j1) for (i in i0..i1) {
                    val k = r0.indice(i, j)
                    val d = hypot(r0.xCentro(i) - x, r0.yCentro(j) - y)
                    if (r0.caminable(k) && d <= radio) {
                        tn[k] = d; cola.add(Nodo(d, nivel, k)); sembradas++
                    }
                }
                if (sembradas == 0) {
                    // Destino fuera del área caminable: se siembra la celda caminable más cercana.
                    corredor.celdaCaminableCercana(nivel, x, y, 10.0)?.let { (k, d) ->
                        tn[k] = d; cola.add(Nodo(d, nivel, k))
                    }
                }
            }

            val di = intArrayOf(1, -1, 0, 0)
            val dj = intArrayOf(0, 0, 1, -1)
            while (cola.isNotEmpty()) {
                val nodo = cola.poll()
                val cn = conocida.getValue(nodo.nivel)
                if (cn[nodo.k]) continue
                val tn = t.getValue(nodo.nivel)
                if (nodo.t > tn[nodo.k] + 1e-9) continue
                cn[nodo.k] = true
                val r = corredor.niveles.getValue(nodo.nivel)

                // Portales.
                portalesDesde[nodo.nivel to nodo.k]?.forEach { (nivelB, kb, costo) ->
                    if (conocida.getValue(nivelB)[kb]) return@forEach
                    val candidato = tn[nodo.k] + costo
                    val pb = porPortal.getValue(nivelB)
                    if (candidato < pb[kb]) pb[kb] = candidato
                    val tb = t.getValue(nivelB)
                    if (candidato < tb[kb]) { tb[kb] = candidato; cola.add(Nodo(candidato, nivelB, kb)) }
                }

                // Vecinas del mismo piso.
                val i = r.i(nodo.k); val j = r.j(nodo.k)
                for (d in 0 until 4) {
                    val ii = i + di[d]; val jj = j + dj[d]
                    if (ii !in 0 until r.nx || jj !in 0 until r.ny) continue
                    val kk = r.indice(ii, jj)
                    if (cn[kk] || !corredor.comunicadas(r, nodo.k, kk)) continue
                    val nuevo = min(actualizar(corredor, r, tn, cn, kk), porPortal.getValue(nodo.nivel)[kk])
                    if (nuevo < tn[kk]) { tn[kk] = nuevo; cola.add(Nodo(nuevo, nodo.nivel, kk)) }
                }
            }
            return CampoGeodesico(corredor, t)
        }

        /** Actualización eikonal upwind de la celda [k] con sus vecinas ya conocidas. */
        private fun actualizar(
            corredor: CorredorZona,
            r: CorredorZona.Rejilla,
            tn: DoubleArray,
            conocida: BooleanArray,
            k: Int,
        ): Double {
            val i = r.i(k); val j = r.j(k)
            fun util(kk: Int): Double =
                if (conocida[kk] && corredor.comunicadas(r, k, kk)) tn[kk] else Double.POSITIVE_INFINITY
            val tx = min(if (i > 0) util(k - 1) else Double.POSITIVE_INFINITY, if (i < r.nx - 1) util(k + 1) else Double.POSITIVE_INFINITY)
            val ty = min(if (j > 0) util(k - r.nx) else Double.POSITIVE_INFINITY, if (j < r.ny - 1) util(k + r.nx) else Double.POSITIVE_INFINITY)
            val h = r.h
            return when {
                tx.isInfinite() && ty.isInfinite() -> Double.POSITIVE_INFINITY
                tx.isInfinite() -> ty + h
                ty.isInfinite() -> tx + h
                abs(tx - ty) < h -> (tx + ty + sqrt(2 * h * h - (tx - ty) * (tx - ty))) / 2
                else -> min(tx, ty) + h
            }
        }
    }
}
