package pe.pucp.aura.algoritmo.campo

import pe.pucp.aura.algoritmo.comun.AngleMath
import pe.pucp.aura.algoritmo.mapa.Conexion
import pe.pucp.aura.algoritmo.mapa.Punto
import pe.pucp.aura.algoritmo.mapa.Zona
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min

/**
 * Área caminable de una zona, rasterizada por piso.
 *
 * Cada conexión horizontal del mapa se convierte en una cápsula (segmento con
 * extremos redondeados) de ancho [Conexion.ancho], o [Config.anchoPorDefecto]
 * si el mapa no lo trae. Las conexiones entre pisos (escaleras, ascensores)
 * no se rasterizan: se guardan como **portales** que unen una celda de un piso
 * con una celda de otro, con el costo de la conexión.
 *
 * **Dueño de celda.** Cada celda caminable pertenece a la conexión cuyo eje
 * está más cerca. Dos celdas vecinas solo se comunican si sus dueños son la
 * misma conexión o conexiones que comparten un punto en el grafo. Así, dos
 * pasillos paralelos que se tocan por un ancho generoso (dos andenes
 * separados por una baranda) no forman un atajo que el grafo no tiene.
 */
class CorredorZona private constructor(
    val config: Config,
    val niveles: Map<Int, Rejilla>,
    val portales: List<Portal>,
    val conexiones: List<Conexion>,
    private val adyacentes: Array<BooleanArray>,
    /** Extremos (ax, ay, bx, by) de cada conexión horizontal; null en las verticales. */
    private val ejes: List<DoubleArray?>,
) {

    data class Config(
        /** Lado de la celda. (m) */
        val resolucion: Double = 0.25,
        /** Ancho de una conexión sin campo `ancho`. (m) */
        val anchoPorDefecto: Double = 2.0,
        /** Margen alrededor del área caminable. (m) */
        val margen: Double = 2.0,
        /** Desnivel a partir del cual una conexión en el mismo piso se trata como vertical. (m) */
        val umbralVertical: Double = 1.2,
        /**
         * Límite de celdas por piso (memoria del teléfono). Si un piso lo
         * supera, [GuiaCampo] reintenta con celdas del doble de lado.
         */
        val maxCeldasPorNivel: Int = 1_000_000,
    )

    /** Rejilla de un piso. `dueno[k]` = índice de conexión, o -1 si no es caminable. */
    class Rejilla(
        val nivel: Int,
        val x0: Double,
        val y0: Double,
        val nx: Int,
        val ny: Int,
        val h: Double,
        val dueno: IntArray,
    ) {
        val tamano: Int get() = nx * ny
        fun indice(i: Int, j: Int): Int = j * nx + i
        fun i(k: Int): Int = k % nx
        fun j(k: Int): Int = k / nx
        fun xCentro(i: Int): Double = x0 + (i + 0.5) * h
        fun yCentro(j: Int): Double = y0 + (j + 0.5) * h
        fun celda(x: Double, y: Double): Int? {
            val i = floor((x - x0) / h).toInt()
            val j = floor((y - y0) / h).toInt()
            return if (i in 0 until nx && j in 0 until ny) indice(i, j) else null
        }
        fun caminable(k: Int): Boolean = dueno[k] >= 0
    }

    /** Une la celda [celdaA] del piso [nivelA] con la celda [celdaB] del piso [nivelB]. */
    data class Portal(
        val conexionId: String,
        val nivelA: Int,
        val celdaA: Int,
        val nivelB: Int,
        val celdaB: Int,
        val costo: Double,
    )

    /** ¿Pueden comunicarse dos celdas vecinas del mismo piso? */
    fun comunicadas(r: Rejilla, k1: Int, k2: Int): Boolean {
        val a = r.dueno[k1]
        val b = r.dueno[k2]
        if (a < 0 || b < 0) return false
        return a == b || adyacentes[a][b]
    }

    /**
     * Rumbo del eje del pasillo en (x, y), en el sentido más parecido a
     * [rumboActual] (un pasillo se camina en los dos sentidos). Es la
     * referencia del corrector de rumbo cuando se guía por campo: no depende
     * de la ruta ni de por dónde la persona cortó camino.
     *
     * Null donde no sirve de referencia: fuera del área, en conexiones anchas
     * (un hall se cruza en cualquier dirección), en conexiones cortas o a
     * menos de [margen] metros de sus extremos (esquinas, cruces).
     */
    fun rumboDelPasillo(
        nivel: Int, x: Double, y: Double, rumboActual: Double,
        anchoMaximo: Double = 4.0, margen: Double = 2.0, largoMinimo: Double = 6.0,
        radioCercania: Double = 1.5,
    ): Double? {
        val r = niveles[nivel] ?: return null
        // La posición estimada suele quedar un poco fuera del borde justo
        // cuando el rumbo está torcido: se usa la celda caminable cercana.
        val k = r.celda(x, y)?.takeIf { r.caminable(it) }
            ?: celdaCaminableCercana(nivel, x, y, radioCercania)?.first
            ?: return null
        val c = r.dueno[k]
        if (c < 0) return null
        val cx = conexiones[c]
        if ((cx.ancho ?: config.anchoPorDefecto) > anchoMaximo) return null
        val (ax, ay, bx, by) = ejes[c] ?: return null
        val vx = bx - ax; val vy = by - ay
        val largo = hypot(vx, vy)
        if (largo < largoMinimo) return null
        val t = ((x - ax) * vx + (y - ay) * vy) / largo
        if (t < margen || t > largo - margen) return null
        val rumbo = AngleMath.normalize(Math.toDegrees(atan2(vx, vy)))
        val opuesto = AngleMath.normalize(rumbo + 180)
        return if (abs(AngleMath.difference(rumboActual, rumbo)) <=
            abs(AngleMath.difference(rumboActual, opuesto))
        ) rumbo else opuesto
    }

    /**
     * Celda caminable más cercana a (x, y) en el piso, buscando en anillos
     * hasta [radioMax] metros. Devuelve la celda y la distancia al centro.
     */
    fun celdaCaminableCercana(nivel: Int, x: Double, y: Double, radioMax: Double): Pair<Int, Double>? {
        val r = niveles[nivel] ?: return null
        val ic = floor((x - r.x0) / r.h).toInt()
        val jc = floor((y - r.y0) / r.h).toInt()
        val anillos = ceil(radioMax / r.h).toInt()
        var mejor: Int? = null
        var mejorD = Double.POSITIVE_INFINITY
        for (a in 0..anillos) {
            // Un anillo más allá de la mejor distancia ya no puede mejorarla.
            if (mejor != null && (a - 1) * r.h > mejorD) break
            for (j in jc - a..jc + a) {
                if (j < 0 || j >= r.ny) continue
                val borde = j == jc - a || j == jc + a
                var i = ic - a
                while (i <= ic + a) {
                    if (i in 0 until r.nx) {
                        val k = r.indice(i, j)
                        if (r.caminable(k)) {
                            val d = hypot(r.xCentro(i) - x, r.yCentro(j) - y)
                            if (d < mejorD) { mejorD = d; mejor = k }
                        }
                    }
                    i += if (borde || a == 0) 1 else 2 * a
                }
            }
        }
        val k = mejor ?: return null
        return if (mejorD <= radioMax) k to mejorD else null
    }

    companion object {

        fun construir(zona: Zona, config: Config = Config()): CorredorZona {
            val puntos = zona.puntos.associateBy { it.id }
            val conexiones = zona.conexiones.filter { puntos[it.puntoAId] != null && puntos[it.puntoBId] != null }
            val n = conexiones.size

            // Adyacencia entre conexiones: comparten un punto.
            val adyacentes = Array(n) { BooleanArray(n) }
            val porPunto = HashMap<String, MutableList<Int>>()
            conexiones.forEachIndexed { c, cx ->
                porPunto.getOrPut(cx.puntoAId) { mutableListOf() }.add(c)
                porPunto.getOrPut(cx.puntoBId) { mutableListOf() }.add(c)
            }
            porPunto.values.forEach { lista ->
                for (a in lista) for (b in lista) adyacentes[a][b] = true
            }

            fun esVertical(cx: Conexion): Boolean {
                val a = puntos.getValue(cx.puntoAId)
                val b = puntos.getValue(cx.puntoBId)
                return a.nivel != b.nivel || abs(a.z - b.z) >= config.umbralVertical
            }

            // Puntos y conexiones horizontales por piso.
            val horizontalesPorNivel = HashMap<Int, MutableList<Int>>()
            conexiones.forEachIndexed { c, cx ->
                if (!esVertical(cx)) {
                    horizontalesPorNivel.getOrPut(puntos.getValue(cx.puntoAId).nivel) { mutableListOf() }.add(c)
                }
            }
            // Pisos que solo tienen puntos (p. ej. el rellano de una escalera aislado).
            zona.puntos.forEach { horizontalesPorNivel.getOrPut(it.nivel) { mutableListOf() } }

            val niveles = HashMap<Int, Rejilla>()
            for ((nivel, indices) in horizontalesPorNivel) {
                niveles[nivel] = rasterizar(nivel, indices, conexiones, puntos, zona.puntos.filter { it.nivel == nivel }, config)
            }

            // Portales: cada conexión vertical une la celda de su punto A con la de su punto B.
            val portales = mutableListOf<Portal>()
            conexiones.forEachIndexed { c, cx ->
                if (!esVertical(cx)) return@forEachIndexed
                val a = puntos.getValue(cx.puntoAId)
                val b = puntos.getValue(cx.puntoBId)
                val ra = niveles[a.nivel] ?: return@forEachIndexed
                val rb = niveles[b.nivel] ?: return@forEachIndexed
                val ka = celdaDePunto(ra, a, c) ?: return@forEachIndexed
                val kb = celdaDePunto(rb, b, c) ?: return@forEachIndexed
                portales += Portal(cx.id, a.nivel, ka, b.nivel, kb, max(cx.distancia, 0.1))
            }
            val ejes = conexiones.map { cx ->
                if (esVertical(cx)) null else {
                    val a = puntos.getValue(cx.puntoAId); val b = puntos.getValue(cx.puntoBId)
                    doubleArrayOf(a.x, a.y, b.x, b.y)
                }
            }
            return CorredorZona(config, niveles, portales, conexiones, adyacentes, ejes)
        }

        /** Celda del punto; si quedó sin dueño (punto aislado) se le asigna la conexión [c]. */
        private fun celdaDePunto(r: Rejilla, p: Punto, c: Int): Int? {
            val k = r.celda(p.x, p.y) ?: return null
            if (r.dueno[k] < 0) r.dueno[k] = c
            return k
        }

        private fun rasterizar(
            nivel: Int,
            indices: List<Int>,
            conexiones: List<Conexion>,
            puntos: Map<String, Punto>,
            puntosDelNivel: List<Punto>,
            config: Config,
        ): Rejilla {
            val h = config.resolucion
            var xmin = Double.POSITIVE_INFINITY; var xmax = Double.NEGATIVE_INFINITY
            var ymin = Double.POSITIVE_INFINITY; var ymax = Double.NEGATIVE_INFINITY
            fun incluir(x: Double, y: Double, r: Double) {
                xmin = min(xmin, x - r); xmax = max(xmax, x + r)
                ymin = min(ymin, y - r); ymax = max(ymax, y + r)
            }
            for (c in indices) {
                val cx = conexiones[c]
                val w = (cx.ancho ?: config.anchoPorDefecto) / 2
                val a = puntos.getValue(cx.puntoAId); val b = puntos.getValue(cx.puntoBId)
                incluir(a.x, a.y, w); incluir(b.x, b.y, w)
            }
            puntosDelNivel.forEach { incluir(it.x, it.y, config.anchoPorDefecto / 2) }
            if (!xmin.isFinite()) { xmin = 0.0; xmax = 0.0; ymin = 0.0; ymax = 0.0 }
            xmin -= config.margen; ymin -= config.margen
            xmax += config.margen; ymax += config.margen
            val nx = max(1, ceil((xmax - xmin) / h).toInt())
            val ny = max(1, ceil((ymax - ymin) / h).toInt())
            require(nx.toLong() * ny <= config.maxCeldasPorNivel) {
                "Piso $nivel: ${nx}×$ny celdas; revisa la escala del mapa o sube la resolución."
            }
            val dueno = IntArray(nx * ny) { -1 }
            val distancia = DoubleArray(nx * ny) { Double.POSITIVE_INFINITY }
            for (c in indices) {
                val cx = conexiones[c]
                val w = (cx.ancho ?: config.anchoPorDefecto) / 2
                val a = puntos.getValue(cx.puntoAId); val b = puntos.getValue(cx.puntoBId)
                val i0 = max(0, floor((min(a.x, b.x) - w - xmin) / h).toInt())
                val i1 = min(nx - 1, floor((max(a.x, b.x) + w - xmin) / h).toInt())
                val j0 = max(0, floor((min(a.y, b.y) - w - ymin) / h).toInt())
                val j1 = min(ny - 1, floor((max(a.y, b.y) + w - ymin) / h).toInt())
                for (j in j0..j1) for (i in i0..i1) {
                    val px = xmin + (i + 0.5) * h
                    val py = ymin + (j + 0.5) * h
                    val d = distanciaASegmento(px, py, a.x, a.y, b.x, b.y)
                    val k = j * nx + i
                    if (d <= w && d < distancia[k]) {
                        distancia[k] = d
                        dueno[k] = c
                    }
                }
            }
            return Rejilla(nivel, xmin, ymin, nx, ny, h, dueno)
        }

        fun distanciaASegmento(px: Double, py: Double, ax: Double, ay: Double, bx: Double, by: Double): Double {
            val vx = bx - ax; val vy = by - ay
            val l2 = vx * vx + vy * vy
            val t = if (l2 < 1e-12) 0.0 else (((px - ax) * vx + (py - ay) * vy) / l2).coerceIn(0.0, 1.0)
            return hypot(px - (ax + t * vx), py - (ay + t * vy))
        }
    }
}
