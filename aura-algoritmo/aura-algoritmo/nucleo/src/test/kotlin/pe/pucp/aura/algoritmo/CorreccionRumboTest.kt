package pe.pucp.aura.algoritmo

import pe.pucp.aura.algoritmo.campo.GuiaCampo
import pe.pucp.aura.algoritmo.comun.AngleMath
import pe.pucp.aura.algoritmo.comun.Vector3
import pe.pucp.aura.algoritmo.indoor.CorrectorRumboTramo
import pe.pucp.aura.algoritmo.indoor.HeadingFusion
import pe.pucp.aura.algoritmo.indoor.MotorInercial
import pe.pucp.aura.algoritmo.mapa.Centro
import pe.pucp.aura.algoritmo.mapa.Conexion
import pe.pucp.aura.algoritmo.mapa.Mapa
import pe.pucp.aura.algoritmo.mapa.Punto
import pe.pucp.aura.algoritmo.mapa.TipoPunto
import pe.pucp.aura.algoritmo.mapa.Zona
import pe.pucp.aura.algoritmo.navegacion.EventoAura
import pe.pucp.aura.algoritmo.navegacion.NavegadorIndoor
import pe.pucp.aura.algoritmo.navegacion.SolicitudRuta
import pe.pucp.aura.algoritmo.registro.FormatoRegistro
import pe.pucp.aura.algoritmo.ruta.SeguidorRuta
import java.io.File
import java.util.Random
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sign
import kotlin.math.sin
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * Corrección de rumbo (informe de Gian del 15/11/2026, pestaña 3), adaptada al
 * núcleo actual (con ConfirmadorPasos):
 *  (a) compuerta de innovación del compás,
 *  (b) umbral absoluto de rumbo en el reconocimiento de esquinas,
 *  (c) corrector de rumbo por tramo recto.
 *
 *     ./gradlew :nucleo:test --tests '*CorreccionRumboTest*'
 *     AURA_RECORRIDOS=120 ./gradlew :nucleo:test --tests '*CorreccionRumboTest*'
 *
 * Las pruebas de recorrido corren el núcleo completo (MotorInercial +
 * NavegadorIndoor) con sensores simulados a 50 Hz, en dos mapas: el de
 * ejemplo (con esquinas de 90°) y el mapa real de la UNI (un pasillo recto de
 * ~119 m con las puertas a los lados). Comparan con y sin las correcciones.
 */
class CorreccionRumboTest {

    // ---------- CorrectorRumboTramo ----------

    @Test
    fun `corrector elimina un desfase constante en marcha recta`() {
        val c = CorrectorRumboTramo()
        var ultimo = 0.0
        repeat(40) { ultimo = c.alPaso(rumboCrudo = 20.0, referencia = 0.0) }
        assertEquals(-20.0, c.desfase, 0.5)
        assertEquals(0.0, AngleMath.difference(0.0, ultimo), 0.5)
    }

    @Test
    fun `corrector no toca el desfase durante un giro`() {
        val c = CorrectorRumboTramo()
        // Seis pasos al norte y un giro a la derecha; la referencia ya es la del tramo nuevo (este).
        listOf(0.0, 2.0, -3.0, 1.0, 0.0, 30.0, 60.0, 90.0).forEach { c.alPaso(it, referencia = 90.0) }
        assertEquals(0.0, c.desfase, 1e-9)
    }

    @Test
    fun `corrector respeta un desvio real y la falta de referencia`() {
        val desvio = CorrectorRumboTramo()
        repeat(20) { desvio.alPaso(rumboCrudo = 40.0, referencia = 0.0) } // 40° > 25°: desvío real
        assertEquals(0.0, desvio.desfase, 1e-9)

        val sinRef = CorrectorRumboTramo()
        repeat(20) { sinRef.alPaso(rumboCrudo = 15.0, referencia = null) }
        assertEquals(0.0, sinRef.desfase, 1e-9)
    }

    @Test
    fun `media circular cruza el norte sin saltar`() {
        assertEquals(
            0.0,
            AngleMath.difference(0.0, CorrectorRumboTramo.mediaCircular(listOf(355.0, 5.0, 357.0, 3.0))),
            1e-9,
        )
    }

    @Test
    fun `corrector tolera la alternancia de pie izquierdo y derecho`() {
        val c = CorrectorRumboTramo()
        repeat(40) { i -> c.alPaso(rumboCrudo = 20.0 + if (i % 2 == 0) 5.0 else -5.0, referencia = 0.0) }
        assertEquals(-20.0, c.desfase, 1.0)
    }

    @Test
    fun `sin referencia el motor proyecta con el rumbo crudo como antes`() {
        val m = MotorInercial()
        assertTrue(m.referenciaRumbo == null)
        assertEquals(m.rumboEfectivo, m.rumboNavegacion, 1e-12)
    }

    // ---------- Compuerta de innovación ----------

    private fun fusionQuieta(rumbo: Double): Pair<HeadingFusion, Double> {
        val f = HeadingFusion()
        f.reset(rumbo)
        var t = 0.0
        repeat(100) { // 2 s de compás coherente: queda alineado
            f.updateGestureSolution(rumbo)
            f.integrateGyro(0.0, 0.02)
            t += 0.02
            f.correct(t, 0.0, false)
        }
        return f to t
    }

    @Test
    fun `compuerta ignora un salto corto del compas y acepta uno sostenido`() {
        // Salto de 40° durante 1.5 s (una columna): el rumbo no se mueve.
        val (corta, t0) = fusionQuieta(90.0)
        var t = t0
        repeat(75) {
            corta.updateGestureSolution(130.0); corta.integrateGyro(0.0, 0.02); t += 0.02
            corta.correct(t, 0.0, false)
        }
        assertTrue(abs(AngleMath.difference(90.0, corta.heading)) < 1.0, "rumbo ${corta.heading}")

        // El mismo salto sostenido 8 s: el giroscopio era el equivocado.
        val (larga, t1) = fusionQuieta(90.0)
        t = t1
        repeat(400) {
            larga.updateGestureSolution(130.0); larga.integrateGyro(0.0, 0.02); t += 0.02
            larga.correct(t, 0.0, false)
        }
        assertTrue(abs(AngleMath.difference(130.0, larga.heading)) < 5.0, "rumbo ${larga.heading}")

        // Sin compuerta (comportamiento anterior), el salto corto sí arrastra el rumbo.
        val (sin, t2) = fusionQuieta(90.0)
        sin.config.compuertaInnovacion = 0.0
        t = t2
        repeat(75) {
            sin.updateGestureSolution(130.0); sin.integrateGyro(0.0, 0.02); t += 0.02
            sin.correct(t, 0.0, false)
        }
        assertTrue(abs(AngleMath.difference(90.0, sin.heading)) > 10.0, "rumbo ${sin.heading}")
    }

    @Test
    fun `compuerta no impide la convergencia inicial`() {
        // Tras un reset a 0° con el compás en 180°, el rumbo debe converger.
        val f = HeadingFusion()
        f.reset(0.0)
        var t = 0.0
        repeat(1500) {
            f.updateGestureSolution(180.0); f.integrateGyro(0.0, 0.02); t += 0.02
            f.correct(t, 0.0, false)
        }
        assertTrue(abs(AngleMath.difference(180.0, f.heading)) < 5.0, "rumbo ${f.heading}")
    }

    // ---------- Recorrido completo con el núcleo ----------

    enum class Escenario(val texto: String) {
        S1("S1 anomalías locales + gestos + esquive"),
        S2("S2 distorsión regional 20° no detectada"),
        S3("S3 teléfono girado 20° respecto a la marcha"),
        S4("S4 rama equivocada (sigue al este en Pasillo central)"),
    }

    enum class Variante(
        val texto: String, val compuerta: Boolean, val esquinas: Boolean, val corrector: Boolean,
        val campo: Boolean = false,
    ) {
        ACTUAL("actual", false, false, false),
        COMPUERTA("a. compuerta de innovación", true, false, false),
        ESQUINAS("b. umbral absoluto en esquinas", false, true, false),
        CORRECTOR("c. corrector por tramo recto", false, false, true),
        TODAS("a + b + c", true, true, true),
        CAMPO("a + b + c + campo", true, true, true, campo = true),
    }

    /** Mapa y ruta del recorrido simulado. */
    data class Recorrido(
        val nombre: String, val archivo: String, val centro: String, val zona: String,
        val origen: String, val destino: String,
        /** Ancho caminable del tramo k (m) de la trayectoria real. */
        val ancho: (Int, Double) -> Double,
        /** Trayectoria real (esquinas) si no es la ruta planificada; null = la ruta (y S4 del ejemplo). */
        val trazado: ((List<Pair<Double, Double>>, Escenario) -> List<Pair<Double, Double>>)? = null,
        /** ¿Ya pasó la bifurcación de S4? (para medir cuánto tarda en detectarse). */
        val trasBifurcacion: (Double, Double) -> Boolean = { x, _ -> x > 10.5 },
    )

    data class Resultado(
        val metros: Double, val desvios: Int, val vozNoPlaneada: Int, val referenciasFalsas: Int,
        val llego: Boolean, val errores: List<Double>,
        /** Distancia real al destino cuando el sistema dijo "llegaste" (m), o null. */
        val errorLlegadaM: Double? = null,
        val metrosHastaDesvio: Double? = null,
    )

    private fun rumbo(dx: Double, dy: Double) = AngleMath.fromRadians(atan2(dx, dy))

    /** Posiciones reales paso a paso sobre la ruta [ruta] (modelo de Kallie: sesgo + ruido por paso). */
    private fun trayectoria(
        rng: Random, ruta: List<Pair<Double, Double>>, ancho: (Int, Double) -> Double,
    ): List<Pair<Double, Double>> {
        val sesgo = rng.nextGaussian() * 3.0
        val out = mutableListOf(ruta[0])
        var lat = 0.0
        val esquivarEn = 3.0 + rng.nextDouble() * 6.0
        var esquivando = 0
        var rumboAnterior: Double? = null
        for (k in 0 until ruta.size - 1) {
            val (ax, ay) = ruta[k]; val (bx, by) = ruta[k + 1]
            val lseg = hypot(bx - ax, by - ay)
            if (lseg < 1e-6) continue
            val ux = (bx - ax) / lseg; val uy = (by - ay) / lseg
            val nx = uy; val ny = -ux
            val r = rumbo(bx - ax, by - ay)
            // Al doblar de verdad, el desplazamiento lateral se vuelve longitudinal.
            if (rumboAnterior != null && abs(AngleMath.difference(rumboAnterior, r)) > 30.0) lat *= 0.3
            rumboAnterior = r
            val w = ancho(k, lseg)
            var s = 0.0
            while (s < lseg) {
                val l = max(0.4, 0.70 + rng.nextGaussian() * 0.05)
                val eps = Math.toRadians(sesgo + rng.nextGaussian() * 5.0)
                s += l * cos(eps); lat += l * sin(eps)
                if (esquivar && k == 0 && esquivando == 0 && s > esquivarEn) esquivando = 10
                if (esquivando > 0) {
                    val objetivo = if (esquivando > 5) 1.8 else 0.0
                    lat += 0.6 * (objetivo - lat); esquivando--
                }
                val lim = w / 2 - 0.3
                if (lim <= 0.1) lat = 0.0 else if (abs(lat) > lim) lat = sign(lat) * (lim - 0.2).coerceAtLeast(0.0)
                val sc = min(s, lseg)
                out += (ax + ux * sc + nx * lat) to (ay + uy * sc + ny * lat)
            }
        }
        return out
    }

    /** Campo magnético en ejes del teléfono plano boca arriba, para un rumbo aparente [psi]. (µT) */
    private fun campo(psi: Double, escala: Double): Vector3 {
        val r = Math.toRadians(psi)
        return Vector3(-25.0 * sin(r) * escala, 25.0 * cos(r) * escala, 1.0 * escala)
    }

    fun recorrer(seed: Long, rec: Recorrido, esc: Escenario, v: Variante): Resultado {
        val rng = Random(seed)
        val (motor, nav) = crearNucleo(v)
        val reg = registrador
        val textoMapa = File(rec.archivo).readText()
        nav.cargarMapaJson(textoMapa)
        check(nav.seleccionarZona(rec.centro, rec.zona)) { "zona ${rec.zona}" }
        reg?.invoke(FormatoRegistro.meta("simulador", FormatoRegistro.huella(textoMapa), rec.zona, rec.destino, null, "mano"))
        reg?.invoke(FormatoRegistro.accion(0.0, "seleccionarZona", "centroId" to rec.centro, "zonaId" to rec.zona))

        // La ruta real es la que planifica el núcleo (en S4 se sigue de largo al este).
        reg?.invoke(FormatoRegistro.accionSolicitarRuta(0.0, SolicitudRuta(rec.centro, rec.zona, rec.origen, rec.destino, navegar = false)))
        val previa = nav.calcularRutaEntre(rec.origen, rec.destino)
        check(previa is pe.pucp.aura.algoritmo.ruta.PlanificadorRuta.Resultado.Ok) { "sin ruta: $previa" }
        val puntosRuta = previa.ruta.puntos.map { it.x to it.y }
        val rutaReal = rec.trazado?.invoke(puntosRuta, esc)
            ?: if (esc == Escenario.S4) puntosRuta.take(4) + listOf(22.0 to 20.0) else puntosRuta
        val real = trayectoria(rng, rutaReal, rec.ancho)
        val destino = puntosRuta.last()

        val rm = Random(10_000 + seed)
        val xs = real.map { it.first }; val ys = real.map { it.second }
        val manchas = List(max(4, real.size / 30)) {
            val p = real[rm.nextInt(real.size)]
            doubleArrayOf(p.first + rm.nextGaussian() * 2, p.second + rm.nextGaussian() * 2, rm.nextGaussian() * 18)
        } + (if (rec.nombre == "ejemplo") listOf(doubleArrayOf(0.0, 20.0, 35.0)) else emptyList()) // torniquetes
        check(xs.isNotEmpty() && ys.isNotEmpty())
        val signo = if (rm.nextDouble() < 0.5) 1.0 else -1.0
        val regional = if (esc == Escenario.S2) 20.0 * signo else 0.0
        val desalineo = if (esc == Escenario.S3) 20.0 * signo else 0.0
        val rs = Random(20_000 + seed)

        var realX = real[0].first; var realY = real[0].second
        var referenciasFalsas = 0
        var trasBifurcacion: Double? = null
        var metrosHastaDesvio: Double? = null
        var errorLlegada: Double? = null
        val eventos = mutableListOf<EventoAura>()
        val puntosPorNombre = previa.ruta.puntos.associate { it.nombre to (it.x to it.y) }
        val fs = 50.0; val tPaso = 0.6
        var t = 0.0
        nav.alEvento = {
            reg?.invoke(FormatoRegistro.evento(t, it))
            eventos += it
            if (it is EventoAura.Desvio && metrosHastaDesvio == null && trasBifurcacion != null) {
                metrosHastaDesvio = trasBifurcacion
            }
            // "Posición corregida en X" a más de 3 m de X: corrección falsa.
            if (it is EventoAura.ReferenciaReconocida) {
                val pt = puntosPorNombre[it.puntoNombre]
                if (pt != null && hypot(realX - pt.first, realY - pt.second) > 3.0) referenciasFalsas++
            }
            if (it is EventoAura.Llegada && errorLlegada == null) {
                errorLlegada = hypot(realX - destino.first, realY - destino.second)
            }
        }

        var yawPrev: Double? = null
        var gestoFin = -1.0; var gestoOff = 0.0
        var proxGesto = -15.0 * kotlin.math.ln(1 - rs.nextDouble())
        val errores = mutableListOf<Double>()

        fun muestra(yawTel: Double, x: Double, y: Double, aLin: Double) {
            var an = regional; var fuerte = false
            for (m in manchas) {
                val g = m[2] * exp(-((x - m[0]) * (x - m[0]) + (y - m[1]) * (y - m[1])) / (2 * 1.5 * 1.5))
                an += g
                if (abs(m[2]) > 25 && abs(g) > 8) fuerte = true
            }
            val tasa = yawPrev?.let { AngleMath.difference(it, yawTel) * fs } ?: 0.0
            yawPrev = yawTel
            val omegaZ = -Math.toRadians(tasa + 0.4 + rs.nextGaussian() * 0.3)
            val m = MotorInercial.Muestra(
                timestamp = t,
                aceleracionLineal = Vector3(0.0, aLin, 0.0),
                gravedad = Vector3(0.0, 0.0, 9.81),
                giroscopio = Vector3(0.0, 0.0, omegaZ),
                campoMagnetico = campo(yawTel + an + rs.nextGaussian() * 2.0, if (fuerte) 1.3 else 1.0),
            )
            reg?.invoke(FormatoRegistro.muestra(m))
            motor.procesarMuestra(m)
            t += 1 / fs
        }

        // 3 s quieto en la entrada mirando por el primer tramo: el rumbo converge.
        val rumbo0 = rumbo(real[1].first - real[0].first, real[1].second - real[0].second)
        repeat(150) { muestra(AngleMath.normalize(rumbo0 + desalineo), real[0].first, real[0].second, 0.0) }
        reg?.invoke(FormatoRegistro.accionSolicitarRuta(t, SolicitudRuta(rec.centro, rec.zona, rec.origen, rec.destino)))
        nav.navegarDesde(rec.origen, rec.destino)
        repeat(10) { muestra(AngleMath.normalize(rumbo0 + desalineo), real[0].first, real[0].second, 0.0) }

        var metros = 0.0
        val marcados = mutableSetOf<String>()
        for (k in 1 until real.size) {
            val (x0, y0) = real[k - 1]; val (x1, y1) = real[k]
            val rumboReal = rumbo(x1 - x0, y1 - y0)
            val n = (tPaso * fs).toInt()
            for (i in 0 until n) {
                if (gestos && t > proxGesto) {
                    gestoOff = rs.nextGaussian() * 25; gestoFin = t + 1.5
                    proxGesto = t - 15.0 * kotlin.math.ln(1 - rs.nextDouble())
                }
                val off = if (t < gestoFin) gestoOff * sin(PI * min(1.0, (gestoFin - t) / 1.5)) else 0.0
                val sway = 6.0 * sin(2 * PI * (1 / (2 * tPaso)) * t)
                val yaw = AngleMath.normalize(rumboReal + desalineo + sway + off)
                val fx = x0 + (x1 - x0) * i / n; val fy = y0 + (y1 - y0) * i / n
                muestra(yaw, fx, fy, 3.9 * abs(sin(PI * i / n)))
            }
            realX = x1; realY = y1
            if (esc == Escenario.S4 && rec.trasBifurcacion(x1, y1)) trasBifurcacion = (trasBifurcacion ?: 0.0) + hypot(x1 - x0, y1 - y0)
            reg?.invoke(FormatoRegistro.pasoHardware(t))
            motor.procesarPasoHardware(t)
            // Verdad de terreno: «Marcar puerta» al pasar a menos de 0.8 m de un punto de la ruta.
            if (reg != null) for (p in previa.ruta.puntos) {
                val id = p.id ?: continue
                if (id !in marcados && hypot(x1 - p.x, y1 - p.y) < 0.8) {
                    marcados += id
                    reg(FormatoRegistro.marca(t, id, "simulado"))
                }
            }
            observador?.invoke(motor, nav, x1, y1)
            metros += hypot(x1 - x0, y1 - y0)
            errores += AngleMath.difference(rumboReal, motor.instantanea().rumboNavegacion)
        }
        // Unos segundos quieto al final: el confirmador de pasos suelta los últimos.
        repeat(100) { muestra(AngleMath.normalize(rumbo(real.last().first - real[real.size - 2].first, real.last().second - real[real.size - 2].second) + desalineo), realX, realY, 0.0) }

        val desvios = eventos.count { it is EventoAura.Desvio || it is EventoAura.SolicitarAsistencia }
        val voz = desvios + referenciasFalsas + eventos.count { it is EventoAura.RutaRecalculada }
        return Resultado(
            metros, desvios, voz, referenciasFalsas, eventos.any { it is EventoAura.Llegada }, errores,
            errorLlegada, metrosHastaDesvio,
        )
    }

    private fun tabla(rec: Recorrido, n: Int, escenarios: List<Escenario>): Map<Pair<Escenario, Variante>, DoubleArray> {
        val tabla = mutableMapOf<Pair<Escenario, Variante>, DoubleArray>()
        val salida = StringBuilder("mapa;escenario;variante;error_medio;p95;desvios_100m;voz_100m;ref_falsas_100m;llegadas;error_llegada_mediana_m\n")
        for (e in escenarios) for (v in Variante.entries) {
            var m = 0.0; var d = 0; var vz = 0; var rf = 0; var ll = 0
            val errs = mutableListOf<Double>()
            val errLlegada = mutableListOf<Double>()
            for (s in 0 until n) {
                val r = recorrer(s.toLong(), rec, e, v)
                m += r.metros; d += r.desvios; vz += r.vozNoPlaneada; rf += r.referenciasFalsas; if (r.llego) ll++
                errs += r.errores.map { abs(it) }
                r.errorLlegadaM?.let { errLlegada += it }
            }
            errs.sort(); errLlegada.sort()
            val fila = doubleArrayOf(
                errs.average(), errs[(errs.size * 0.95).toInt()], 100 * d / m, 100 * vz / m, 100 * rf / m,
                100.0 * ll / n, errLlegada.getOrNull(errLlegada.size / 2) ?: Double.NaN,
            )
            tabla[e to v] = fila
            salida.append("${rec.nombre};${e.name};${v.name};" + fila.joinToString(";") { "%.2f".format(it) } + "\n")
            println(
                "%-8s %-40s %-30s err %5.1f° p95 %5.1f° | desvíos %5.2f | voz %5.2f | ref. falsas %5.2f (/100 m) | llegó %5.1f %% | error al llegar %4.1f m"
                    .format(rec.nombre, e.texto, v.texto, fila[0], fila[1], fila[2], fila[3], fila[4], fila[5], fila[6])
            )
        }
        System.getenv("AURA_SALIDA")?.let { File(it).appendText(salida.toString()) }
        return tabla
    }

    @Test
    fun `recorrido completo con el nucleo en el mapa de ejemplo`() {
        val n = (System.getenv("AURA_RECORRIDOS") ?: "40").toInt()
        val t = tabla(EJEMPLO, n, listOf(Escenario.S1, Escenario.S2, Escenario.S3))
        // Las tres correcciones juntas no deben aumentar los mensajes de voz no
        // planificados ni bajar las llegadas en ningún escenario.
        for (e in listOf(Escenario.S1, Escenario.S2, Escenario.S3)) {
            val antes = t.getValue(e to Variante.ACTUAL)
            val despues = t.getValue(e to Variante.TODAS)
            assertTrue(despues[3] <= antes[3], "$e voz: ${antes[3]} → ${despues[3]} /100 m")
            assertTrue(despues[5] >= antes[5] - 10.0, "$e llegadas: ${antes[5]} → ${despues[5]} %")
        }
    }

    @Test
    fun `recorrido completo con el nucleo en el pasillo real de la UNI`() {
        // Usa el mapa real de la carpeta datos/ (el mismo que lleva la app). Si se
        // regrabó la UNI y cambiaron los ids, la prueba se salta: actualizar UNI abajo.
        val archivo = File(UNI.archivo)
        if (!archivo.exists()) { println("UNI: no está ${archivo.path}, se salta"); return }
        val prueba = NavegadorIndoor().apply { cargarMapaJson(archivo.readText()) }
        if (!prueba.seleccionarZona(UNI.centro, UNI.zona)) { println("UNI: la zona ${UNI.zona} ya no existe, se salta"); return }
        val n = (System.getenv("AURA_RECORRIDOS") ?: "20").toInt()
        val t = tabla(UNI, n, listOf(Escenario.S1, Escenario.S2, Escenario.S3))
        for (e in listOf(Escenario.S1, Escenario.S2, Escenario.S3)) {
            val antes = t.getValue(e to Variante.ACTUAL)
            val despues = t.getValue(e to Variante.TODAS)
            assertTrue(despues[3] <= antes[3] + 0.5, "$e voz: ${antes[3]} → ${despues[3]} /100 m")
            assertTrue(despues[5] >= antes[5] - 10.0, "$e llegadas: ${antes[5]} → ${despues[5]} %")
        }
    }

    @Test
    fun `una rama equivocada se sigue detectando`() {
        val n = (System.getenv("AURA_RECORRIDOS") ?: "40").toInt()
        val detecciones = mutableMapOf<Variante, Int>()
        for (v in listOf(Variante.ACTUAL, Variante.TODAS)) {
            val metros = (0 until n).map { recorrer(it.toLong(), EJEMPLO, Escenario.S4, v).metrosHastaDesvio }
            val detectados = metros.filterNotNull().sorted()
            val mediana = detectados.getOrNull(detectados.size / 2) ?: Double.NaN
            println("%-40s %-30s detectada %3d / %d | mediana %.1f m tras la bifurcación".format(Escenario.S4.texto, v.texto, detectados.size, n, mediana))
            detecciones[v] = detectados.size
        }
        // Las correcciones no deben esconder un desvío real.
        assertTrue(detecciones.getValue(Variante.TODAS) >= detecciones.getValue(Variante.ACTUAL) - 0.05 * n)
    }

    /**
     * Trazado tipo Estación Central (supuesto, a la espera del mapa real): un
     * pasillo de acceso de 15 m, un hall abierto de 12 m grabado por su eje en
     * L, que la gente cruza cortando la esquina; tres giros de 90° y dos andenes
     * paralelos a 4 m con anchos de 4 m (sus áreas se tocan). Compara la guía
     * por línea con la guía por campo.
     */
    @Test
    fun `recorrido tipo Central con hall abierto y andenes paralelos`() {
        val n = (System.getenv("AURA_RECORRIDOS") ?: "20").toInt()
        val t = tabla(CENTRAL, n, listOf(Escenario.S1, Escenario.S2, Escenario.S3))
        for (e in listOf(Escenario.S1, Escenario.S2, Escenario.S3)) {
            val linea = t.getValue(e to Variante.TODAS)
            val campo = t.getValue(e to Variante.CAMPO)
            assertTrue(campo[3] <= linea[3] + 0.5, "$e voz: ${linea[3]} → ${campo[3]} /100 m")
            assertTrue(campo[5] >= linea[5] - 10.0, "$e llegadas: ${linea[5]} → ${campo[5]} %")
        }
        val detecciones = mutableMapOf<Variante, Int>()
        for (v in listOf(Variante.ACTUAL, Variante.TODAS, Variante.CAMPO)) {
            val metros = (0 until n).map { recorrer(it.toLong(), CENTRAL, Escenario.S4, v).metrosHastaDesvio }
            val detectados = metros.filterNotNull().sorted()
            val mediana = detectados.getOrNull(detectados.size / 2) ?: Double.NaN
            println("%-8s %-40s %-30s detectada %3d / %d | mediana %.1f m tras la bifurcación".format("central", "S4 andén equivocado (sur)", v.texto, detectados.size, n, mediana))
            System.getenv("AURA_SALIDA")?.let { File(it).appendText("central;S4;${v.name};${detectados.size};$n;${"%.2f".format(mediana)}\n") }
            detecciones[v] = detectados.size
        }
        // El campo no debe esconder el andén equivocado.
        assertTrue(detecciones.getValue(Variante.CAMPO) >= detecciones.getValue(Variante.TODAS) - 0.1 * n)
    }

    /**
     * T9: el mapa REAL de la Estación Central (zona `zn_central_rev` de
     * `aura_mapas_limpio.json`, armada por `preparar_central.py` con el recorrido de
     * Gustavo del 21/11/2026): dos andenes con pasillo recto y una rama a cada puerta,
     * unidos al fondo por un pasillo y al otro extremo por una curva en U.
     * Recorrido: «Salida Sur 1» → «Embarque Norte 3», cruzando por el pasillo que une
     * norte y sur. S4: tras cruzar, dobla hacia el Embarque Norte 1 (sentido equivocado
     * en el andén correcto).
     *
     * El mapa no trae anchos medidos: para la variante CAMPO se usa una copia con
     * anchos SUPUESTOS (andén 4 m, cruces y ramas 3 m). Aceptación de T9
     * (02_TAREAS.md): llegadas ≥ 80 % en S3 y desvío detectado en ≥ 95 % de los S4.
     * Se imprime; aquí solo se exige no empeorar.
     */
    @Test
    fun `recorrido con el mapa real de la Central`() {
        val rec = CENTRAL_REAL ?: run { println("Central real: no está la zona zn_central_rev en $ARCHIVO_CENTRAL_REAL, se salta"); return }
        val n = (System.getenv("AURA_RECORRIDOS") ?: "20").toInt()
        val t = tabla(rec, n, listOf(Escenario.S1, Escenario.S2, Escenario.S3))
        for (e in listOf(Escenario.S1, Escenario.S2, Escenario.S3)) {
            val antes = t.getValue(e to Variante.ACTUAL)
            val linea = t.getValue(e to Variante.TODAS)
            val campo = t.getValue(e to Variante.CAMPO)
            assertTrue(linea[5] >= antes[5] - 10.0, "$e llegadas: ${antes[5]} → ${linea[5]} %")
            assertTrue(campo[5] >= linea[5] - 10.0, "$e llegadas con campo: ${linea[5]} → ${campo[5]} %")
        }
        // S4 en dos casos: (a) tras cruzar dobla hacia Norte 1 (el andén se acaba a ~7 m:
        // poco recorrido para confirmar un desvío por línea); (b) sale de «Inicio junto al
        // Embarque Norte 4» en sentido contrario (hacia la curva) yendo al Embarque Norte 2.
        for ((caso, r) in listOf("S4 sentido equivocado tras cruzar" to rec, "S4 sale en sentido contrario" to CENTRAL_REAL_CONTRARIO!!)) {
            val detecciones = mutableMapOf<Variante, Int>()
            for (v in listOf(Variante.ACTUAL, Variante.TODAS, Variante.CAMPO)) {
                val metros = (0 until n).map { recorrer(it.toLong(), r, Escenario.S4, v).metrosHastaDesvio }
                val detectados = metros.filterNotNull().sorted()
                val mediana = detectados.getOrNull(detectados.size / 2) ?: Double.NaN
                println("%-8s %-40s %-30s detectada %3d / %d | mediana %.1f m tras la bifurcación".format("central*", caso, v.texto, detectados.size, n, mediana))
                System.getenv("AURA_SALIDA")?.let { File(it).appendText("central_real;$caso;${v.name};${detectados.size};$n;${"%.2f".format(mediana)}\n") }
                detecciones[v] = detectados.size
            }
            assertTrue(detecciones.getValue(Variante.CAMPO) >= detecciones.getValue(Variante.TODAS) - 0.1 * n, caso)
        }
    }

    companion object {
        /** Mapa con la Estación Central real (T9). Se cambia con AURA_MAPA_CENTRAL. */
        val ARCHIVO_CENTRAL_REAL: String =
            System.getenv("AURA_MAPA_CENTRAL") ?: "../../../datos/mapas-interiores/aura_mapas_limpio.json"

        /** Mapa de la Central real con anchos supuestos (archivo temporal), centro, zona y puntos. */
        private val CENTRAL_REAL_MAPA: Triple<String, Pair<String, String>, Map<String, Punto>>? by lazy {
            val archivo = File(ARCHIVO_CENTRAL_REAL)
            if (!archivo.exists()) return@lazy null
            val mapa = Mapa.desdeJson(archivo.readText())
            val (centro, zona) = mapa.centros.firstNotNullOfOrNull { c ->
                c.zonas.firstOrNull { it.id == "zn_central_rev" }?.let { c to it }
            } ?: return@lazy null
            val porId = zona.puntos.associateBy { it.id }
            // Anchos SUPUESTOS solo para la simulación: andenes 4 m, cruces y ramas 3 m.
            fun anchoSupuesto(a: Punto, b: Punto) = if (abs(b.x - a.x) > abs(b.y - a.y)) 3.0 else 4.0
            val conAnchos = zona.copy(conexiones = zona.conexiones.map { c ->
                c.copy(ancho = anchoSupuesto(porId.getValue(c.puntoAId), porId.getValue(c.puntoBId)))
            })
            val f = File.createTempFile("aura_central_real", ".json")
            f.writeText(mapa.copy(centros = mapa.centros.map { c ->
                if (c.id == centro.id) c.copy(zonas = c.zonas.map { z -> if (z.id == zona.id) conAnchos else z }) else c
            }).aJson())
            f.deleteOnExit()
            Triple(f.path, centro.id to zona.id, porId)
        }

        /** Salida Sur 1 → Embarque Norte 3, cruzando; S4: tras cruzar, hacia Norte 1. */
        val CENTRAL_REAL: Recorrido? by lazy {
            val (archivo, ids, porId) = CENTRAL_REAL_MAPA ?: return@lazy null
            val origen = porId["pt_central_SS1"] ?: return@lazy null       // Salida Sur 1
            val destino = porId["pt_central_N3"] ?: return@lazy null       // Embarque Norte 3 (Línea A)
            val norte1 = porId["pt_central_N1"] ?: return@lazy null        // Embarque Norte 1
            val cruce = porId["pt_central_CXN_p"] ?: return@lazy null      // pasillo norte frente al pasillo que une
            Recorrido(
                "central*", archivo, ids.first, ids.second, origen.id, destino.id,
                ancho = { _, largo -> if (largo < 2.0) 1.5 else 3.5 },
                trazado = { puntos, esc ->
                    if (esc != Escenario.S4) puntos
                    else {
                        // Hasta el pasillo norte frente al cruce y luego al fondo, al Embarque Norte 1.
                        val i = puntos.indexOfFirst { hypot(it.first - cruce.x, it.second - cruce.y) < 0.5 }
                        check(i >= 0) { "la ruta no pasa por el cruce" }
                        puntos.take(i + 1) + listOf(norte1.x to norte1.y)
                    }
                },
                trasBifurcacion = { x, y -> x > cruce.x - 4.0 && y < cruce.y - 1.0 },
            )
        }

        /** «Inicio junto al Embarque Norte 4» → Embarque Norte 2; S4: sale hacia la curva (al revés). */
        val CENTRAL_REAL_CONTRARIO: Recorrido? by lazy {
            val (archivo, ids, porId) = CENTRAL_REAL_MAPA ?: return@lazy null
            val inicio = porId["pt_central_entrada"] ?: return@lazy null
            val destino = porId["pt_central_N2"] ?: return@lazy null
            val salidaNorte1 = porId["pt_central_SN1_p"] ?: return@lazy null
            Recorrido(
                "central*", archivo, ids.first, ids.second, inicio.id, destino.id,
                ancho = { _, largo -> if (largo < 2.0) 1.5 else 3.5 },
                trazado = { puntos, esc ->
                    if (esc != Escenario.S4) puntos else listOf(inicio.x to inicio.y, salidaNorte1.x to salidaNorte1.y)
                },
                trasBifurcacion = { _, y -> y > inicio.y + 1.0 },
            )
        }
        /** Para barridos de parámetros desde fuera de la prueba. */
        var configCorrector: CorrectorRumboTramo.Config? = null
        /** Para aislar causas en la simulación: sin gestos con el teléfono, sin esquive. */
        var gestos = true
        var esquivar = true
        /** Para depurar: se llama tras cada paso con el motor, el navegador y la posición real. */
        var observador: ((MotorInercial, NavegadorIndoor, Double, Double) -> Unit)? = null
        /**
         * T7: si no es null, recibe el recorrido como registro de campo (NDJSON,
         * ver FormatoRegistro), igual que el registrador de AuraOrquestador.
         */
        var registrador: ((String) -> Unit)? = null

        /** Motor y navegador de la variante [v]; ReproductorRegistroTest usa los mismos. */
        fun crearNucleo(v: Variante): Pair<MotorInercial, NavegadorIndoor> {
            val motor = MotorInercial(MotorInercial.Config(usarPasosDeHardware = true))
            configCorrector?.let { motor.correctorRumbo.config = it }
            motor.fusion.config.compuertaInnovacion = if (v.compuerta) 20.0 else 0.0
            val nav = NavegadorIndoor(
                motor,
                NavegadorIndoor.Config(
                    corregirRumboConMapa = v.corrector,
                    seguidor = SeguidorRuta.Config(validarRumboEsquina = v.esquinas),
                    campo = GuiaCampo.Config(modo = if (v.campo) GuiaCampo.Modo.SIEMPRE else GuiaCampo.Modo.NUNCA),
                ),
            )
            return motor to nav
        }

        private val ANCHOS_EJEMPLO = listOf(6.0, 4.0, 3.0, 2.5)

        val EJEMPLO = Recorrido(
            "ejemplo", System.getenv("AURA_MAPA") ?: "../ejemplos/aura_mapas_ejemplo.json",
            "ct_uni", "zn_ingreso", "pt_entrada", "pt_banos",
            ancho = { k, _ -> ANCHOS_EJEMPLO.getOrElse(k) { 3.0 } },
        )

        /** Pasillo de unos 3 m; el ramal corto a la puerta, 1.5 m. Anchos supuestos. */
        val UNI = Recorrido(
            "UNI", System.getenv("AURA_MAPA_UNI") ?: "../../../datos/mapas-interiores/aura_mapas_limpio.json",
            "ct_2e327e2c5709", "zn_grmw0xnh5q_rev",
            "pt_grmw0xnh5q_1", "pt_grmw0xnh5q_44", // Entrada → Embarque Norte 1 (Línea A), puerta 1
            ancho = { _, largo -> if (largo < 2.0) 1.5 else 3.0 },
        )

        /** Mapa del trazado tipo Central, escrito a un archivo temporal. */
        private val ARCHIVO_CENTRAL: String by lazy {
            fun p(id: String, x: Double, y: Double, tipo: TipoPunto = TipoPunto.REFERENCIA, nombre: String = id) =
                Punto(id = id, nombre = nombre, tipo = tipo, x = x, y = y, z = 0.0)
            val acceso = p("c_acceso", 0.0, -15.0, TipoPunto.ENTRADA, "Acceso desde la calle")
            val e = p("c_entrada", 0.0, 0.0, nombre = "Entrada al hall")
            val a = p("c_hall_o", 0.0, 12.0, nombre = "Hall, lado oeste")
            val b = p("c_hall_e", 18.0, 12.0, nombre = "Hall, lado este")
            val c = p("c_pas_n", 18.0, 30.0, nombre = "Inicio del andén norte")
            val n1 = p("c_n1", 30.0, 30.0, TipoPunto.DESTINO, "Embarque N1")
            val n2 = p("c_n2", 45.0, 30.0, TipoPunto.DESTINO, "Embarque N2")
            val n3 = p("c_n3", 70.0, 30.0, TipoPunto.DESTINO, "Embarque N3")
            val g = p("c_pas_s", 30.0, 12.0, nombre = "Pasillo al andén sur")
            val h = p("c_and_s", 30.0, 26.0, nombre = "Inicio del andén sur")
            val s1 = p("c_s1", 45.0, 26.0, TipoPunto.DESTINO, "Embarque S1")
            val s2 = p("c_s2", 70.0, 26.0, TipoPunto.DESTINO, "Embarque S2")
            fun cx(u: Punto, v: Punto, w: Double) =
                Conexion(puntoAId = u.id, puntoBId = v.id, distancia = hypot(u.x - v.x, u.y - v.y), ancho = w)
            val zona = Zona(
                id = "zn_central_tipo", nombre = "Central (trazado supuesto)",
                puntos = listOf(acceso, e, a, b, c, n1, n2, n3, g, h, s1, s2),
                conexiones = listOf(
                    cx(acceso, e, 3.0), // pasillo de acceso de 15 m
                    cx(e, a, 12.0), cx(a, b, 12.0), // hall abierto, grabado por su eje en L
                    cx(b, c, 3.0), cx(c, n1, 4.0), cx(n1, n2, 4.0), cx(n2, n3, 4.0),
                    cx(b, g, 6.0), cx(g, h, 3.0), cx(h, s1, 4.0), cx(s1, s2, 4.0),
                ),
            )
            val f = File.createTempFile("aura_central_tipo", ".json")
            f.writeText(Mapa(centros = listOf(Centro(id = "ct_central_tipo", nombre = "Central tipo", zonas = listOf(zona)))).aJson())
            f.deleteOnExit()
            f.path
        }

        /**
         * La gente cruza el hall en diagonal hacia la esquina este y luego sube
         * por el pasillo al andén norte. En S4 sigue al este y entra al andén sur.
         */
        val CENTRAL: Recorrido by lazy {
            Recorrido(
                "central", ARCHIVO_CENTRAL, "ct_central_tipo", "zn_central_tipo", "c_acceso", "c_n2",
                ancho = { k, _ -> listOf(3.0, 12.0, 12.0, 3.0, 3.0, 4.0).getOrElse(k) { 4.0 } },
                trazado = { _, esc ->
                    if (esc == Escenario.S4) listOf(0.0 to -15.0, 0.0 to 0.0, 2.5 to 9.5, 16.0 to 11.5, 30.0 to 12.5, 30.0 to 26.0, 55.0 to 26.0)
                    else listOf(0.0 to -15.0, 0.0 to 0.0, 2.5 to 9.5, 16.0 to 11.5, 18.0 to 13.0, 18.0 to 30.0, 45.0 to 30.0)
                },
                trasBifurcacion = { x, y -> x > 20.0 && y < 20.0 || x > 25.0 },
            )
        }
    }
}
