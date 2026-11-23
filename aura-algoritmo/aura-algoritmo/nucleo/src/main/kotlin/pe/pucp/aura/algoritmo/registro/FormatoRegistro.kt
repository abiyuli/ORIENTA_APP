package pe.pucp.aura.algoritmo.registro

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import pe.pucp.aura.algoritmo.comun.Vector3
import pe.pucp.aura.algoritmo.indoor.MotorInercial
import pe.pucp.aura.algoritmo.navegacion.EventoAura
import pe.pucp.aura.algoritmo.navegacion.JsonContrato
import pe.pucp.aura.algoritmo.navegacion.SolicitudRuta

/**
 * Registro de campo (tarea T7): una línea JSON por entrada (NDJSON), con el
 * tiempo `t` en segundos del reloj monótono de los sensores.
 *
 * ```
 * {"tipo":"muestra","t":12.34,"acc":[x,y,z],"grav":[x,y,z],"giro":[x,y,z],"mag":[x,y,z]|null,"magNoCal":false,"rumboSistema":null}
 * {"tipo":"altitud","t":12.35,"m":153.2}
 * {"tipo":"paso_hw","t":12.80}
 * {"tipo":"marca","t":20.1,"puntoId":"pt_grmw0xnh5q_44","nota":"puerta real"}
 * {"tipo":"evento","t":21.0,"json":{...EventoAura...}}
 * {"tipo":"voz","t":21.0,"prioridad":1,"texto":"...","resultado":"dicha|caducada|cortada|repetida"}
 * {"tipo":"meta","celular":"...","mapa":"<sha256>","zona":"...","destino":"...","perfil":"...","modoLlevar":"mano|bolsillo"}
 * {"tipo":"accion","t":5.0,"nombre":"solicitarRuta","solicitud":{...SolicitudRuta...}}
 * ```
 *
 * `muestra` lleva los campos de [MotorInercial.Muestra] con todos sus
 * decimales (`Double.toString`), para que la reproducción en la PC dé los
 * mismos números que el teléfono.
 *
 * `accion` (agregado a lo que pide T7): las llamadas del frontend que mueven la
 * navegación (`seleccionarZona`, `iniciarEn`, `solicitarRuta`,
 * `confirmarPosicion`, `confirmarPosicionPorLetrero`, `cancelarNavegacion`,
 * `restaurarFactorZancada`). Sin ellas no se puede reproducir un recorrido: el
 * registro no diría dónde empezó ni cuándo se corrigió la posición.
 *
 * Solo biblioteca estándar y kotlinx-serialization: lo usan el orquestador
 * (Android) y el reproductor de las pruebas (PC).
 */
object FormatoRegistro {

    const val MUESTRA = "muestra"
    const val ALTITUD = "altitud"
    const val PASO_HW = "paso_hw"
    const val MARCA = "marca"
    const val EVENTO = "evento"
    const val VOZ = "voz"
    const val META = "meta"
    const val ACCION = "accion"

    /** Resultados posibles de una frase en ColaVoz. */
    val RESULTADOS_VOZ = setOf("dicha", "caducada", "cortada", "repetida")

    private val json = Json { ignoreUnknownKeys = true }

    // ---------- Escritura ----------

    /** Línea de una muestra (50 por segundo): se arma a mano, sin objetos intermedios. */
    fun muestra(m: MotorInercial.Muestra): String = buildString(220) {
        append("{\"tipo\":\"muestra\",\"t\":").append(num(m.timestamp))
        append(",\"acc\":"); vector(m.aceleracionLineal)
        append(",\"grav\":"); vector(m.gravedad)
        append(",\"giro\":"); vector(m.giroscopio)
        append(",\"mag\":"); m.campoMagnetico?.let { vector(it) } ?: append("null")
        append(",\"magNoCal\":").append(m.magnetometroNoCalibrado)
        append(",\"rumboSistema\":").append(m.rumboSistema?.let { num(it) } ?: "null")
        append('}')
    }

    fun altitud(t: Double, metros: Double): String =
        "{\"tipo\":\"altitud\",\"t\":${num(t)},\"m\":${num(metros)}}"

    fun pasoHardware(t: Double): String = "{\"tipo\":\"paso_hw\",\"t\":${num(t)}}"

    fun marca(t: Double, puntoId: String, nota: String = ""): String = buildJsonObject {
        put("tipo", MARCA); put("t", t); put("puntoId", puntoId); put("nota", nota)
    }.toString()

    fun evento(t: Double, evento: EventoAura): String = buildJsonObject {
        put("tipo", EVENTO); put("t", t)
        put("json", JsonContrato.encodeToJsonElement(EventoAura.serializer(), evento))
    }.toString()

    fun voz(t: Double, prioridad: Int, texto: String, resultado: String): String {
        require(resultado in RESULTADOS_VOZ) { "resultado de voz desconocido: $resultado" }
        return buildJsonObject {
            put("tipo", VOZ); put("t", t); put("prioridad", prioridad); put("texto", texto); put("resultado", resultado)
        }.toString()
    }

    fun meta(
        celular: String, mapa: String, zona: String?, destino: String?, perfil: String?, modoLlevar: String?,
    ): String = buildJsonObject {
        put("tipo", META); put("celular", celular); put("mapa", mapa)
        put("zona", zona); put("destino", destino); put("perfil", perfil); put("modoLlevar", modoLlevar)
    }.toString()

    /** Línea de una acción del frontend; [args] son pares nombre → valor (String, Number, Boolean o null). */
    fun accion(t: Double, nombre: String, vararg args: Pair<String, Any?>): String = buildJsonObject {
        put("tipo", ACCION); put("t", t); put("nombre", nombre)
        for ((k, v) in args) put(k, aJson(v))
    }.toString()

    fun accionSolicitarRuta(t: Double, solicitud: SolicitudRuta): String = buildJsonObject {
        put("tipo", ACCION); put("t", t); put("nombre", "solicitarRuta")
        put("solicitud", JsonContrato.encodeToJsonElement(SolicitudRuta.serializer(), solicitud))
    }.toString()

    /** Huella SHA-256 (hex) del texto del mapa, para el campo `mapa` de `meta`. */
    fun huella(texto: String): String =
        java.security.MessageDigest.getInstance("SHA-256").digest(texto.toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it) }

    // ---------- Lectura ----------

    /** Una entrada leída del registro. */
    sealed class Entrada {
        abstract val t: Double?

        data class Muestra(val muestra: MotorInercial.Muestra) : Entrada() { override val t get() = muestra.timestamp }
        data class Altitud(override val t: Double, val metros: Double) : Entrada()
        data class PasoHardware(override val t: Double) : Entrada()
        data class Marca(override val t: Double, val puntoId: String, val nota: String) : Entrada()
        data class Evento(override val t: Double, val tipoEvento: String, val json: JsonObject) : Entrada() {
            /** El evento como objeto, o null si es de una versión que esta librería no conoce. */
            fun comoEventoAura(): EventoAura? = runCatching {
                JsonContrato.decodeFromJsonElement(EventoAura.serializer(), json)
            }.getOrNull()
        }
        data class Voz(override val t: Double, val prioridad: Int, val texto: String, val resultado: String) : Entrada()
        data class Meta(val campos: JsonObject) : Entrada() {
            override val t: Double? get() = null
            fun texto(clave: String): String? = (campos[clave] as? JsonPrimitive)?.contentOrNull
        }
        data class Accion(override val t: Double, val nombre: String, val args: JsonObject) : Entrada() {
            fun texto(clave: String): String? = (args[clave] as? JsonPrimitive)?.contentOrNull
            fun numero(clave: String): Double? = (args[clave] as? JsonPrimitive)?.doubleOrNull
        }
        /** Línea con un `tipo` que esta versión no conoce: se ignora al reproducir. */
        data class Otra(override val t: Double?, val tipo: String) : Entrada()
    }

    /**
     * Lee una línea. Devuelve null si está vacía; lanza [IllegalArgumentException]
     * si no es JSON o le falta un campo obligatorio.
     */
    fun leer(linea: String): Entrada? {
        val texto = linea.trim()
        if (texto.isEmpty()) return null
        val o = try {
            json.parseToJsonElement(texto).jsonObject
        } catch (e: Exception) {
            throw IllegalArgumentException("línea que no es JSON: ${texto.take(80)}", e)
        }
        val tipo = o.texto("tipo") ?: throw IllegalArgumentException("línea sin tipo: ${texto.take(80)}")
        fun t() = o.numero("t") ?: throw IllegalArgumentException("$tipo sin t")
        return when (tipo) {
            MUESTRA -> Entrada.Muestra(
                MotorInercial.Muestra(
                    timestamp = t(),
                    aceleracionLineal = o.vector("acc") ?: throw IllegalArgumentException("muestra sin acc"),
                    gravedad = o.vector("grav") ?: throw IllegalArgumentException("muestra sin grav"),
                    giroscopio = o.vector("giro") ?: throw IllegalArgumentException("muestra sin giro"),
                    campoMagnetico = o.vector("mag"),
                    magnetometroNoCalibrado = (o["magNoCal"] as? JsonPrimitive)?.booleanOrNull ?: false,
                    rumboSistema = o.numero("rumboSistema"),
                )
            )
            ALTITUD -> Entrada.Altitud(t(), o.numero("m") ?: throw IllegalArgumentException("altitud sin m"))
            PASO_HW -> Entrada.PasoHardware(t())
            MARCA -> Entrada.Marca(t(), o.texto("puntoId") ?: throw IllegalArgumentException("marca sin puntoId"), o.texto("nota") ?: "")
            EVENTO -> {
                val ev = o["json"] as? JsonObject ?: throw IllegalArgumentException("evento sin json")
                Entrada.Evento(t(), ev.texto("evento") ?: "?", ev)
            }
            VOZ -> Entrada.Voz(
                t(), (o["prioridad"] as? JsonPrimitive)?.intOrNull ?: 2, o.texto("texto") ?: "", o.texto("resultado") ?: "dicha",
            )
            META -> Entrada.Meta(o)
            ACCION -> Entrada.Accion(t(), o.texto("nombre") ?: throw IllegalArgumentException("accion sin nombre"), o)
            else -> Entrada.Otra(o.numero("t"), tipo)
        }
    }

    /** Lee un registro completo (texto NDJSON). */
    fun leerTodo(texto: String): List<Entrada> = texto.lineSequence().mapNotNull { leer(it) }.toList()

    // ---------- Interno ----------

    private fun num(v: Double): String = if (v.isFinite()) v.toString() else "null"

    private fun StringBuilder.vector(v: Vector3) {
        append('[').append(num(v.x)).append(',').append(num(v.y)).append(',').append(num(v.z)).append(']')
    }

    private fun aJson(v: Any?): JsonElement = when (v) {
        null -> JsonNull
        is String -> JsonPrimitive(v)
        is Number -> JsonPrimitive(v)
        is Boolean -> JsonPrimitive(v)
        else -> JsonPrimitive(v.toString())
    }

    private fun JsonObject.texto(k: String): String? = (this[k] as? JsonPrimitive)?.takeIf { it.isString }?.content
    private fun JsonObject.numero(k: String): Double? = (this[k] as? JsonPrimitive)?.doubleOrNull

    private fun JsonObject.vector(k: String): Vector3? {
        val e = this[k] ?: return null
        if (e is JsonNull) return null
        val a = e.jsonArray
        require(a.size == 3) { "$k debe tener 3 componentes" }
        return Vector3(a[0].jsonPrimitive.doubleOrNull ?: 0.0, a[1].jsonPrimitive.doubleOrNull ?: 0.0, a[2].jsonPrimitive.doubleOrNull ?: 0.0)
    }
}
