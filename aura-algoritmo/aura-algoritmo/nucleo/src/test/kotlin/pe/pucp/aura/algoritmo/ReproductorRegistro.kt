package pe.pucp.aura.algoritmo

import pe.pucp.aura.algoritmo.indoor.MotorInercial
import pe.pucp.aura.algoritmo.navegacion.EventoAura
import pe.pucp.aura.algoritmo.navegacion.JsonContrato
import pe.pucp.aura.algoritmo.navegacion.NavegadorIndoor
import pe.pucp.aura.algoritmo.navegacion.SolicitudRuta
import pe.pucp.aura.algoritmo.registro.FormatoRegistro
import pe.pucp.aura.algoritmo.registro.FormatoRegistro.Entrada
import pe.pucp.aura.algoritmo.ruta.PlanificadorRuta
import pe.pucp.aura.algoritmo.ruta.RutaCalculada
import java.io.File
import kotlin.math.hypot

/**
 * T7: reproduce en la PC un registro de campo (NDJSON, ver [FormatoRegistro])
 * con el núcleo completo (MotorInercial + NavegadorIndoor), en el mismo orden
 * en que el teléfono procesó cada línea.
 *
 * Entrega: los eventos que vio el teléfono y los que da la PC, el error
 * longitudinal y lateral en cada «Marcar puerta», los avisos no planificados
 * por cada 100 m, los recálculos y el tiempo en cada estado de confianza.
 *
 * Configuración por defecto = la de la app con la tarea T2:
 * `MotorInercial.Config()` y `NavegadorIndoor.Config(recalculoSilencioso = true)`.
 * Si AuraNativo usa otra, pasarla en [fabrica].
 *
 * El barómetro se da por presente si el registro trae líneas `altitud` (el
 * orquestador solo las escribe si el teléfono lo tiene).
 */
class ReproductorRegistro(
    private val fabrica: () -> Pair<MotorInercial, NavegadorIndoor> = ::nucleoDeLaApp,
) {

    /** Error de la posición estimada en una marca de verdad de terreno. */
    data class ErrorMarca(
        val t: Double,
        val puntoId: String,
        val puntoNombre: String,
        /** Distancia total (m). */
        val errorM: Double,
        /** A lo largo de la ruta vigente: + adelantado, − atrasado (m). null si no había ruta. */
        val longitudinalM: Double?,
        /** De costado: + a la derecha de la marcha (m). null si no había ruta. */
        val lateralM: Double?,
    )

    data class Resultado(
        val muestras: Int,
        /** Tipos de evento (`"desvio"`, `"llegada"`…) en orden, tal como los registró el teléfono. */
        val secuenciaRegistrada: List<String>,
        /** Lo mismo, reproducido en la PC. */
        val secuenciaReproducida: List<String>,
        val marcas: List<ErrorMarca>,
        /** Distancia caminada según el PDR (suma de pasos). (m) */
        val metros: Double,
        /** desvio + solicitar_asistencia + ruta_recalculada reproducidos. */
        val avisosNoPlaneados: Int,
        /** «Posición corregida» reproducidas (antes se hablaban; con T4 vibran). */
        val referencias: Int,
        /** Veces que la ruta vigente cambió sin que lo pidiera el frontend (con o sin aviso). */
        val recalculos: Int,
        /** Pasos dados en cada estado de confianza. */
        val pasosPorConfianza: Map<String, Int>,
        /** (t, estado) cada vez que cambió la confianza. */
        val cambiosConfianza: List<Pair<Double, String>>,
        val accionesDesconocidas: Int,
    ) {
        /** Eventos que no se pueden reproducir en la PC (GNSS): no se comparan. */
        private fun comparables(s: List<String>) = s.filter { it != "alerta_exterior" }

        val comparablesRegistrados get() = comparables(secuenciaRegistrada)
        val comparablesReproducidos get() = comparables(secuenciaReproducida)

        fun registrados(tipo: String) = secuenciaRegistrada.count { it == tipo }
        fun reproducidos(tipo: String) = secuenciaReproducida.count { it == tipo }

        val avisosPor100m: Double get() = if (metros > 0) 100.0 * avisosNoPlaneados / metros else 0.0

        fun informe(): String = buildString {
            appendLine("Registro: $muestras muestras, %.1f m caminados (PDR)".format(metros))
            for (tipo in (secuenciaRegistrada + secuenciaReproducida).distinct().sorted()) {
                appendLine("  %-22s teléfono %3d | PC %3d".format(tipo, registrados(tipo), reproducidos(tipo)))
            }
            appendLine("Avisos no planificados: $avisosNoPlaneados (%.2f /100 m); «Posición corregida»: $referencias; recálculos: $recalculos".format(avisosPor100m))
            appendLine("Pasos por confianza: $pasosPorConfianza")
            if (cambiosConfianza.isNotEmpty()) {
                appendLine("Cambios de confianza: " + cambiosConfianza.joinToString { (t, c) -> "%.1f s %s".format(t, c) })
            }
            if (marcas.isEmpty()) appendLine("Sin marcas de verdad de terreno.")
            for (m in marcas) {
                appendLine(
                    "  marca %7.1f s %-28s error %5.2f m | longitudinal %s | lateral %s".format(
                        m.t, m.puntoNombre.take(28), m.errorM,
                        m.longitudinalM?.let { "%+6.2f m".format(it) } ?: "  —   ",
                        m.lateralM?.let { "%+6.2f m".format(it) } ?: "  —   ",
                    )
                )
            }
            if (accionesDesconocidas > 0) appendLine("Acciones que esta versión no conoce (ignoradas): $accionesDesconocidas")
        }
    }

    fun reproducir(entradas: List<Entrada>, mapaJson: String): Resultado {
        val (motor, nav) = fabrica()
        motor.tieneBarometro = entradas.any { it is Entrada.Altitud }
        nav.cargarMapaJson(mapaJson)

        val reproducidos = mutableListOf<String>()
        nav.alEvento = { reproducidos += tipoDe(it) }

        var metros = 0.0
        val pasosPorConfianza = sortedMapOf<String, Int>()
        val cambios = mutableListOf<Pair<Double, String>>()
        var ultimaConfianza: String? = null
        val delNavegador = motor.alEvento
        motor.alEvento = { e ->
            delNavegador?.invoke(e)
            if (e is MotorInercial.Evento.Paso) {
                metros += e.longitud
                if (nav.ruta != null) {
                    val c = nav.estado().confianza.name
                    pasosPorConfianza[c] = (pasosPorConfianza[c] ?: 0) + 1
                    if (c != ultimaConfianza) { cambios += e.timestamp to c; ultimaConfianza = c }
                }
            }
        }

        val registrados = mutableListOf<String>()
        val marcas = mutableListOf<ErrorMarca>()
        var muestras = 0
        var recalculos = 0
        var desconocidas = 0
        var rutaVista: RutaCalculada? = null

        for (e in entradas) {
            when (e) {
                is Entrada.Muestra -> { motor.procesarMuestra(e.muestra); muestras++ }
                is Entrada.Altitud -> motor.procesarAltitudBarometrica(e.metros, e.t)
                is Entrada.PasoHardware -> motor.procesarPasoHardware(e.t)
                is Entrada.Evento -> registrados += e.tipoEvento
                is Entrada.Marca -> errorEnMarca(nav, motor, e)?.let { marcas += it }
                is Entrada.Accion -> {
                    if (!aplicar(nav, motor, e) { reproducidos += it }) desconocidas++
                    rutaVista = nav.ruta // lo que cambie una acción no es un recálculo
                }
                is Entrada.Voz, is Entrada.Meta, is Entrada.Otra -> Unit
            }
            val r = nav.ruta
            if (r !== rutaVista) {
                if (rutaVista != null && r != null) recalculos++
                rutaVista = r
            }
        }

        val avisos = reproducidos.count { it == "desvio" || it == "solicitar_asistencia" || it == "ruta_recalculada" }
        return Resultado(
            muestras = muestras,
            secuenciaRegistrada = registrados,
            secuenciaReproducida = reproducidos,
            marcas = marcas,
            metros = metros,
            avisosNoPlaneados = avisos,
            referencias = reproducidos.count { it == "referencia" },
            recalculos = recalculos,
            pasosPorConfianza = pasosPorConfianza,
            cambiosConfianza = cambios,
            accionesDesconocidas = desconocidas,
        )
    }

    /**
     * Repite una llamada del frontend, como la hace AuraOrquestador.
     * @return false si la acción no se conoce.
     */
    private fun aplicar(
        nav: NavegadorIndoor, motor: MotorInercial, a: Entrada.Accion, emitir: (String) -> Unit,
    ): Boolean {
        when (a.nombre) {
            "seleccionarZona" -> nav.seleccionarZona(a.texto("centroId") ?: return false, a.texto("zonaId") ?: return false)
            "iniciarEn" -> nav.iniciarEn(a.texto("puntoId") ?: return false)
            "confirmarPosicion" -> nav.confirmarPosicion(a.texto("puntoId") ?: return false)
            "confirmarPosicionPorLetrero" ->
                nav.confirmarPosicionPorLetrero(a.texto("puntoId") ?: return false, a.numero("distanciaM") ?: 3.0)
            "cancelarNavegacion" -> nav.cancelarNavegacion()
            "restaurarFactorZancada" -> motor.zancada.restaurar(a.numero("factor") ?: return false)
            "solicitarRuta" -> {
                val json = a.args["solicitud"] ?: return false
                val solicitud = JsonContrato.decodeFromJsonElement(SolicitudRuta.serializer(), json)
                // AuraOrquestador.solicitarRuta emite SinRuta si no hay ruta.
                val r = nav.resolver(solicitud)
                if (r is PlanificadorRuta.Resultado.Error) emitir("sin_ruta")
            }
            else -> return false
        }
        return true
    }

    private fun errorEnMarca(nav: NavegadorIndoor, motor: MotorInercial, m: Entrada.Marca): ErrorMarca? {
        if (!motor.pdr.origenFijado) return null
        val punto = nav.zona?.punto(m.puntoId)
            ?: nav.mapa.centros.flatMap { it.zonas }.firstNotNullOfOrNull { it.punto(m.puntoId) }
            ?: return null
        val p = motor.pdr.posicion
        val ex = p.x - punto.x
        val ey = p.y - punto.y
        val tangente = nav.ruta?.let { tangenteCercana(it, punto.x, punto.y) }
        return ErrorMarca(
            t = m.t,
            puntoId = m.puntoId,
            puntoNombre = punto.nombre,
            errorM = hypot(ex, ey),
            longitudinalM = tangente?.let { (tx, ty) -> ex * tx + ey * ty },
            lateralM = tangente?.let { (tx, ty) -> ex * ty - ey * tx },
        )
    }

    /** Dirección unitaria del tramo de la ruta más cercano a (x, y). */
    private fun tangenteCercana(r: RutaCalculada, x: Double, y: Double): Pair<Double, Double>? {
        var mejor: Pair<Double, Double>? = null
        var dMin = Double.POSITIVE_INFINITY
        for (i in 0 until r.puntos.size - 1) {
            val a = r.puntos[i]; val b = r.puntos[i + 1]
            val dx = b.x - a.x; val dy = b.y - a.y
            val l = hypot(dx, dy)
            if (l < 1e-6) continue
            val u = (((x - a.x) * dx + (y - a.y) * dy) / (l * l)).coerceIn(0.0, 1.0)
            val d = hypot(x - (a.x + u * dx), y - (a.y + u * dy))
            if (d < dMin) { dMin = d; mejor = dx / l to dy / l }
        }
        return mejor
    }

    companion object {
        /** El núcleo como lo crea la app: valores por defecto + recálculo silencioso (T2). */
        fun nucleoDeLaApp(): Pair<MotorInercial, NavegadorIndoor> {
            val motor = MotorInercial(MotorInercial.Config())
            return motor to NavegadorIndoor(motor, NavegadorIndoor.Config(recalculoSilencioso = true))
        }

        /** Nombre del evento en el contrato JSON (`"desvio"`, `"llegada"`…). */
        fun tipoDe(e: EventoAura): String =
            JsonContrato.encodeToJsonElement(EventoAura.serializer(), e)
                .let { (it as kotlinx.serialization.json.JsonObject)["evento"].toString().trim('"') }

        /**
         * El mapa del registro: el de `AURA_REGISTRO_MAPA` si está, si no, el de
         * [candidatos] cuya huella SHA-256 coincide con la línea `meta`.
         *
         * La huella se compara con el texto tal cual y también con los fines de línea
         * pasados a LF: en Windows git deja los .json con CRLF (`core.autocrlf`), y el
         * mismo mapa daba otra huella (las pruebas fallaban solo en Windows).
         */
        fun buscarMapa(entradas: List<Entrada>, candidatos: List<File>): File {
            System.getenv("AURA_REGISTRO_MAPA")?.takeIf { it.isNotBlank() }?.let { return File(it) }
            val huella = entradas.filterIsInstance<Entrada.Meta>().firstOrNull()?.texto("mapa")
            require(!huella.isNullOrBlank()) { "El registro no trae la huella del mapa: usar AURA_REGISTRO_MAPA=<archivo>." }
            return candidatos.filter { it.isFile }.firstOrNull { f ->
                val texto = f.readText()
                FormatoRegistro.huella(texto) == huella || FormatoRegistro.huella(texto.replace("\r\n", "\n")) == huella
            } ?: error("Ningún mapa conocido tiene la huella $huella: usar AURA_REGISTRO_MAPA=<archivo>.")
        }

        /** Mapas del repositorio donde buscar por huella (rutas relativas a `nucleo/`). */
        val MAPAS_CONOCIDOS: List<File>
            get() = listOf(File("../ejemplos/aura_mapas_ejemplo.json")) +
                (File("../../../datos/mapas-interiores").listFiles { f -> f.name.endsWith(".json") }?.sortedBy { it.name }.orEmpty())
    }
}
