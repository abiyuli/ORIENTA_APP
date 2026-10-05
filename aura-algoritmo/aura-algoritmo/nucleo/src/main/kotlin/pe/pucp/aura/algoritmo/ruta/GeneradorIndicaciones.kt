package pe.pucp.aura.algoritmo.ruta

import pe.pucp.aura.algoritmo.comun.AngleMath
import kotlin.math.abs
import kotlin.math.roundToInt

/**
 * Convierte la geometría de una ruta en indicaciones paso a paso.
 *
 * El giro en cada punto sale de comparar el rumbo del tramo por el que se llega
 * con el del tramo por el que se sale. Los tramos consecutivos casi alineados
 * se funden en una sola indicación ("camina 25 metros"), porque anunciar
 * "sigue de frente" en cada punto intermedio de un pasillo recto satura al
 * usuario sin darle información.
 *
 * Además de izquierda/derecha, cada giro lleva su **posición horaria** (12 de
 * frente, 3 a la derecha, 9 a la izquierda, 6 detrás), que es la convención con
 * que se entrena la orientación y movilidad de personas con discapacidad visual
 * y distingue sin ambigüedad un giro suave de uno cerrado.
 */
class GeneradorIndicaciones(var config: Config = Config()) {

    data class Config(
        /** Incluir "(a las 3)" en el texto. */
        val usarReloj: Boolean = true,
        /** Por debajo de este giro se considera seguir de frente. (grados) */
        val umbralRecto: Double = 20.0,
        /** Hasta aquí el giro es "ligero". (grados) */
        val umbralLigero: Double = 50.0,
        /** Hasta aquí el giro es normal; más allá, "cerrado". (grados) */
        val umbralCerrado: Double = 130.0,
        /** Por encima de esto es media vuelta. (grados) */
        val umbralMediaVuelta: Double = 165.0,
    )

    private class Maniobra(
        val tipo: TipoIndicacion,
        val puntoIndice: Int,
        val enM: Double,
        val giro: Double,
        val rumbo: Double,
        var distancia: Double,
        var haciaIndice: Int,
        var cambioNivel: Int,
        var deltaZ: Double,
    )

    /**
     * @param rumboUsuario hacia dónde mira el usuario ahora, si se sabe. Con él
     *   la primera indicación es relativa ("gira a tu derecha"); sin él, se da
     *   en puntos cardinales.
     */
    fun generar(puntos: List<PuntoRuta>, tramos: List<Tramo>, rumboUsuario: Double?): List<Indicacion> {
        if (puntos.isEmpty()) return emptyList()
        val destino = puntos.last()
        if (tramos.isEmpty()) {
            return listOf(
                Indicacion(
                    orden = 0, tipo = TipoIndicacion.LLEGADA,
                    texto = "Ya estás en ${destino.nombre}.",
                    distanciaM = 0.0, enM = 0.0, puntoIndice = 0,
                    puntoId = destino.id, puntoNombre = destino.nombre, haciaNombre = destino.nombre,
                    rumboGrados = 0.0, cardinal = cardinal(0.0), giroGrados = 0.0, reloj = null,
                    nivel = destino.nivel,
                )
            )
        }

        val maniobras = mutableListOf<Maniobra>()

        // --- Primera maniobra.
        val primero = tramos.first()
        maniobras += if (primero.vertical) {
            val giro = if (tieneRumbo(primero)) rumboUsuario?.let { AngleMath.difference(it, primero.rumboGrados) } ?: 0.0 else 0.0
            maniobraVertical(primero, 0, giro)
        } else {
            val giro = rumboUsuario?.let { AngleMath.difference(it, primero.rumboGrados) } ?: 0.0
            Maniobra(
                TipoIndicacion.INICIO, 0, 0.0, giro, primero.rumboGrados,
                primero.distanciaM, 1, 0, primero.deltaZ,
            )
        }
        var ultimoRumboHorizontal: Double? =
            if (!primero.vertical || tieneRumbo(primero)) primero.rumboGrados else null

        // --- Un punto de decisión por cada unión entre tramos.
        for (i in 1 until tramos.size) {
            val tramo = tramos[i]
            val actual = maniobras.last()

            if (tramo.vertical) {
                val subir = tramo.cambioNivel > 0 || (tramo.cambioNivel == 0 && tramo.deltaZ > 0)
                val mismoSentido = actual.tipo == (if (subir) TipoIndicacion.SUBIR else TipoIndicacion.BAJAR)
                if (mismoSentido && actual.haciaIndice == i) {
                    // Un tramo de escalera partido en varios segmentos es una sola subida.
                    actual.distancia += tramo.distanciaM
                    actual.haciaIndice = i + 1
                    actual.cambioNivel += tramo.cambioNivel
                    actual.deltaZ += tramo.deltaZ
                } else {
                    // Una escalera tiene dirección: si sube hacia el norte y se
                    // venía por un pasillo hacia el este, hay que girar a la
                    // izquierda AL PIE de la escalera, no arriba. Un ascensor
                    // no tiene dirección en planta y no implica giro.
                    val giro = if (tieneRumbo(tramo)) ultimoRumboHorizontal?.let { AngleMath.difference(it, tramo.rumboGrados) } ?: 0.0 else 0.0
                    maniobras += maniobraVertical(tramo, i, giro)
                }
                if (tieneRumbo(tramo)) ultimoRumboHorizontal = tramo.rumboGrados
                continue
            }

            val referencia = ultimoRumboHorizontal
            val veniaDeVertical = tramos[i - 1].vertical
            val giro = referencia?.let { AngleMath.difference(it, tramo.rumboGrados) } ?: 0.0
            val tipo = clasificar(giro)

            if (tipo == TipoIndicacion.SEGUIR_RECTO && !veniaDeVertical && actual.haciaIndice == i) {
                actual.distancia += tramo.distanciaM
                actual.haciaIndice = i + 1
            } else {
                maniobras += Maniobra(
                    tipo, i, tramo.inicioM, giro, tramo.rumboGrados,
                    tramo.distanciaM, i + 1, 0, tramo.deltaZ,
                )
            }
            ultimoRumboHorizontal = tramo.rumboGrados
        }

        // --- Render.
        val total = tramos.last().inicioM + tramos.last().distanciaM
        val resultado = maniobras.mapIndexed { orden, m ->
            val desde = puntos[m.puntoIndice]
            val hacia = puntos[m.haciaIndice.coerceAtMost(puntos.lastIndex)]
            Indicacion(
                orden = orden,
                tipo = m.tipo,
                texto = texto(m, hacia, rumboUsuario != null),
                distanciaM = m.distancia,
                enM = m.enM,
                puntoIndice = m.puntoIndice,
                puntoId = desde.id,
                puntoNombre = desde.nombre,
                haciaNombre = hacia.nombre,
                rumboGrados = m.rumbo,
                cardinal = cardinal(m.rumbo),
                giroGrados = m.giro,
                reloj = reloj(m.giro),
                nivel = hacia.nivel,
            )
        }.toMutableList()

        resultado += Indicacion(
            orden = resultado.size,
            tipo = TipoIndicacion.LLEGADA,
            texto = "Has llegado a ${destino.nombre}.",
            distanciaM = 0.0,
            enM = total,
            puntoIndice = puntos.lastIndex,
            puntoId = destino.id,
            puntoNombre = destino.nombre,
            haciaNombre = destino.nombre,
            rumboGrados = tramos.last().rumboGrados,
            cardinal = cardinal(tramos.last().rumboGrados),
            giroGrados = 0.0,
            reloj = null,
            nivel = destino.nivel,
        )
        return resultado
    }

    fun clasificar(giro: Double): TipoIndicacion {
        val a = abs(giro)
        val derecha = giro > 0
        return when {
            a < config.umbralRecto -> TipoIndicacion.SEGUIR_RECTO
            a < config.umbralLigero ->
                if (derecha) TipoIndicacion.GIRO_LIGERO_DERECHA else TipoIndicacion.GIRO_LIGERO_IZQUIERDA
            a < config.umbralCerrado ->
                if (derecha) TipoIndicacion.GIRO_DERECHA else TipoIndicacion.GIRO_IZQUIERDA
            a < config.umbralMediaVuelta ->
                if (derecha) TipoIndicacion.GIRO_CERRADO_DERECHA else TipoIndicacion.GIRO_CERRADO_IZQUIERDA
            else -> TipoIndicacion.MEDIA_VUELTA
        }
    }

    private fun maniobraVertical(tramo: Tramo, indice: Int, giro: Double): Maniobra {
        val subir = tramo.cambioNivel > 0 || (tramo.cambioNivel == 0 && tramo.deltaZ > 0)
        return Maniobra(
            if (subir) TipoIndicacion.SUBIR else TipoIndicacion.BAJAR,
            indice, tramo.inicioM, giro, tramo.rumboGrados,
            tramo.distanciaM, indice + 1, tramo.cambioNivel, tramo.deltaZ,
        )
    }

    /** Escalera o rampa con dirección en planta; un ascensor no la tiene. */
    private fun tieneRumbo(tramo: Tramo) = tramo.horizontalM >= 1.0

    private fun texto(m: Maniobra, hacia: PuntoRuta, conRumboUsuario: Boolean): String {
        val d = metros(m.distancia)
        val destino = hacia.nombre
        val horario = if (config.usarReloj) reloj(m.giro)?.let { " (a las $it)" } ?: "" else ""
        return when (m.tipo) {
            TipoIndicacion.INICIO ->
                if (!conRumboUsuario) {
                    "Camina $d hacia el ${cardinal(m.rumbo)} hasta $destino."
                } else when (clasificar(m.giro)) {
                    TipoIndicacion.SEGUIR_RECTO -> "Camina de frente $d hasta $destino."
                    TipoIndicacion.MEDIA_VUELTA -> "Da media vuelta y camina $d hasta $destino."
                    else -> "${frasGiro(clasificar(m.giro), deTu = true)}$horario y camina $d hasta $destino."
                }
            TipoIndicacion.SEGUIR_RECTO -> "Sigue $d hacia el ${cardinal(m.rumbo)} hasta $destino."
            TipoIndicacion.MEDIA_VUELTA -> "Da media vuelta y camina $d hasta $destino."
            TipoIndicacion.SUBIR, TipoIndicacion.BAJAR -> {
                val n = abs(m.cambioNivel)
                val tipoGiro = clasificar(m.giro)
                val subir = m.tipo == TipoIndicacion.SUBIR
                // Con giro previo: "Gira a la izquierda (a las 9) y sube un piso…".
                val prefijo = when (tipoGiro) {
                    TipoIndicacion.SEGUIR_RECTO -> ""
                    else -> "${frasGiro(tipoGiro, deTu = false)}$horario y "
                }
                val verbo = if (prefijo.isEmpty()) (if (subir) "Sube" else "Baja") else (if (subir) "sube" else "baja")
                val cuanto = when {
                    n == 1 -> "un piso"
                    n > 1 -> "$n pisos"
                    // Rampa o mezanine: desnivel real sin cambio de piso.
                    else -> "${metros(abs(m.deltaZ))} de desnivel"
                }
                "$prefijo$verbo $cuanto hasta $destino."
            }
            TipoIndicacion.LLEGADA -> "Has llegado a $destino."
            else -> "${frasGiro(m.tipo, deTu = false)}$horario y camina $d hasta $destino."
        }
    }

    private fun frasGiro(tipo: TipoIndicacion, deTu: Boolean): String {
        val lado = { derecha: Boolean -> if (deTu) (if (derecha) "a tu derecha" else "a tu izquierda") else (if (derecha) "a la derecha" else "a la izquierda") }
        return when (tipo) {
            TipoIndicacion.GIRO_LIGERO_DERECHA -> "Gira ligeramente ${lado(true)}"
            TipoIndicacion.GIRO_DERECHA -> "Gira ${lado(true)}"
            TipoIndicacion.GIRO_CERRADO_DERECHA -> "Gira bruscamente ${lado(true)}"
            TipoIndicacion.GIRO_LIGERO_IZQUIERDA -> "Gira ligeramente ${lado(false)}"
            TipoIndicacion.GIRO_IZQUIERDA -> "Gira ${lado(false)}"
            TipoIndicacion.GIRO_CERRADO_IZQUIERDA -> "Gira bruscamente ${lado(false)}"
            TipoIndicacion.MEDIA_VUELTA -> "Da media vuelta"
            else -> "Sigue de frente"
        }
    }

    companion object {
        private val CARDINALES = listOf("norte", "noreste", "este", "sureste", "sur", "suroeste", "oeste", "noroeste")

        fun cardinal(rumbo: Double): String =
            CARDINALES[((AngleMath.normalize(rumbo) / 45.0).roundToInt()) % 8]

        /** Giro en posición horaria: 0° → 12, +90° → 3, −90° → 9, 180° → 6. */
        fun reloj(giro: Double): Int? {
            if (!giro.isFinite()) return null
            var h = (giro / 30.0).roundToInt()
            if (h <= 0) h += 12
            return h
        }

        /**
         * Distancia en palabras: al metro hasta 30 m, de cinco en cinco después.
         * Para quien no ve el pasillo, "20 metros" cuando son 22 es una puerta
         * de diferencia.
         */
        fun metros(d: Double): String {
            val r = if (d < 30) d.roundToInt() else ((d / 5.0).roundToInt() * 5)
            return if (r <= 1) "1 metro" else "$r metros"
        }
    }
}
