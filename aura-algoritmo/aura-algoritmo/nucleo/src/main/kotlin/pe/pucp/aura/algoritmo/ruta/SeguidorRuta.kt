package pe.pucp.aura.algoritmo.ruta

import pe.pucp.aura.algoritmo.comun.AngleMath
import pe.pucp.aura.algoritmo.comun.Posicion
import pe.pucp.aura.algoritmo.comun.Posicionado
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.sign

/**
 * Seguimiento en vivo de una ruta: dónde va el usuario sobre ella, qué indicación
 * toca anunciar, si se salió del camino y si llegó.
 *
 * ## Mejora de precisión XY
 *
 * Con la ruta conocida, el PDR deja de ir a ciegas. Hay dos fuentes de error y
 * cada una tiene su corrección:
 *
 *  - **Error lateral** (lo deja el rumbo: 3° de sesgo son 1.6 m de desvío en
 *    30 m de pasillo). Mientras el usuario está dentro del corredor, se propone
 *    llevarlo una fracción de la distancia hacia el eje del pasillo en cada
 *    paso. Fuera del corredor no se corrige: ahí puede haberse desviado de
 *    verdad, y ocultarlo sería peor.
 *  - **Error a lo largo** (lo deja la zancada: un 10 % de error son 3 m en 30 m).
 *    El pasillo no lo revela, pero las esquinas sí: cuando el usuario completa
 *    un giro parecido en sentido y magnitud al de la ruta, cerca de donde la
 *    ruta gira, ese punto es una posición conocida. Se propone llevar allí el
 *    lugar del giro — y, de paso, calibrar la zancada del usuario.
 *
 * La clase sólo **propone** las correcciones en [Actualizacion]; aplicarlas al
 * PDR es cosa del [pe.pucp.aura.algoritmo.navegacion.NavegadorIndoor].
 */
class SeguidorRuta(val ruta: RutaCalculada, var config: Config = Config()) {

    data class Config(
        /** Error lateral a partir del cual se está fuera de la ruta. (m) */
        val umbralDesvio: Double = 4.0,
        /** Actualizaciones seguidas fuera de la ruta para declarar desvío. */
        val actualizacionesParaDesvio: Int = 4,
        /** Semi-ancho del pasillo dentro del cual se corrige el error lateral. (m) */
        val anchoCorredor: Double = 1.5,
        /** Fracción del error lateral que se corrige en cada paso. */
        val gananciaCorreccion: Double = 0.35,
        /**
         * Diferencia máxima entre el rumbo del usuario y el del pasillo para
         * corregir el error lateral. (grados) Quien camina de través no está
         * recorriendo el pasillo: tirar de él hacia el eje sólo retrasaría
         * darse cuenta de que se está yendo.
         */
        val alineacionMaxima: Double = 35.0,
        /**
         * Penalización para los tramos de otro piso al emparejar. (m)
         *
         * Preferencia, no prohibición: justo después de una escalera el cambio
         * de piso puede no haberse registrado todavía (sin barómetro, o con el
         * evento aún sosteniéndose), y un filtro estricto ignoraría el pasillo
         * del andén y daría un desvío falso. Con pisos superpuestos en la misma
         * XY, en cambio, la penalización hace ganar al del piso actual.
         */
        val penalizacionOtroPiso: Double = 3.0,
        /** Distancia al destino a la que se da por llegado. (m) */
        val radioLlegada: Double = 1.5,
        /** Distancia antes de la maniobra a la que se anuncia. (m) */
        val distanciaAviso: Double = 3.0,
        /** Usar los giros del usuario en las esquinas como referencia de posición. */
        val usarGirosComoReferencia: Boolean = true,
        /** Giro mínimo de la ruta y del usuario para considerarlo esquina. (grados) */
        val giroMinimoReferencia: Double = 50.0,
        /** Diferencia máxima entre el giro del usuario y el de la ruta. (grados) */
        val margenAngularReferencia: Double = 35.0,
        /** Distancia máxima, a lo largo de la ruta, entre el giro y la esquina. (m) */
        val ventanaReferencia: Double = 6.0,
        /** Tiempo en que se mide el giro del usuario. (s) */
        val ventanaGiro: Double = 3.0,
        /** Tiempo que el rumbo debe quedar estable tras el giro. (s) */
        val estabilidadGiro: Double = 0.8,
        /**
         * Distancia a los extremos del tramo dentro de la cual el tramo no sirve
         * de referencia de rumbo. (m) Cerca de una esquina el usuario puede
         * estar ya girando o caminando hacia el tramo siguiente.
         */
        val margenReferenciaRumbo: Double = 2.0,
        /**
         * Exigir que el rumbo antes y después del giro coincida con el de los
         * pasillos de la esquina, no sólo el ángulo girado. Evita reconocer como
         * esquina la vuelta de un esquive o un gesto con el teléfono, que movía
         * el PDR varios metros y decía "Posición corregida" sin motivo.
         */
        val validarRumboEsquina: Boolean = true,
    )

    /**
     * Esquina reconocida: dónde está según el mapa, cuánto hay que mover el PDR
     * y en qué instante se dobló (para no cargarle al tramo anterior los pasos
     * dados después de doblar).
     */
    data class Referencia(val punto: PuntoRuta, val dx: Double, val dy: Double, val instante: Double)

    data class Actualizacion(
        val progresoM: Double,
        val restanteM: Double,
        val tramoActual: Int,
        val errorLateralM: Double,
        /** Proyección de la posición sobre la ruta, para dibujarla en el frontend. */
        val posicionEnRuta: Posicion?,
        /** Corrección lateral propuesta para el PDR. */
        val correccion: Pair<Double, Double>?,
        /** Esquina reconocida, si la hubo en esta actualización. */
        val referencia: Referencia?,
        val siguienteIndicacion: Indicacion?,
        val distanciaASiguienteM: Double?,
        /** Indicaciones que toca anunciar ahora, en orden. */
        val avisos: List<Indicacion>,
        val desviado: Boolean,
        /** true sólo en la actualización en que empieza el desvío. */
        val nuevoDesvio: Boolean,
        val llegada: Boolean,
    )

    private data class MuestraRumbo(val t: Double, val rumbo: Double, val x: Double, val y: Double)

    private var tramoActual = 0
    var progresoM: Double = 0.0
        private set
    var desviado: Boolean = false
        private set
    var llegada: Boolean = false
        private set

    private val anunciadas = mutableSetOf<Int>()
    private val esquinasUsadas = mutableSetOf<Int>()
    private var fueraSeguidas = 0
    private val historial = ArrayDeque<MuestraRumbo>()
    private val total = ruta.distanciaTotalM

    /** Arranca el seguimiento y devuelve la primera indicación a anunciar. */
    fun iniciar(): List<Indicacion> {
        val primera = ruta.indicaciones.firstOrNull() ?: return emptyList()
        anunciadas += primera.orden
        if (primera.tipo == TipoIndicacion.LLEGADA) llegada = true
        return listOf(primera)
    }

    /**
     * Procesa la posición actual. Llamar tras cada paso.
     *
     * @param rumbo rumbo actual del usuario, para reconocer las esquinas.
     */
    fun actualizar(posicion: Posicionado, nivel: Int, rumbo: Double, timestamp: Double): Actualizacion {
        if (llegada || ruta.tramos.isEmpty()) {
            return Actualizacion(
                progresoM = total, restanteM = 0.0, tramoActual = ruta.tramos.lastIndex.coerceAtLeast(0),
                errorLateralM = 0.0, posicionEnRuta = null, correccion = null, referencia = null,
                siguienteIndicacion = null, distanciaASiguienteM = null, avisos = emptyList(),
                desviado = false, nuevoDesvio = false, llegada = true,
            )
        }

        registrarRumbo(timestamp, rumbo, posicion)

        // --- Ascensor en curso: se da por superado al alcanzar el piso de llegada.
        avanzarAscensores(nivel, posicion)

        // --- Emparejamiento: proyección sobre los tramos cercanos.
        val proyeccion = emparejar(posicion, nivel)
        tramoActual = proyeccion.tramo
        progresoM = proyeccion.progreso
        val errorLateral = proyeccion.distancia

        // --- Desvío.
        fueraSeguidas = if (errorLateral > config.umbralDesvio) fueraSeguidas + 1 else 0
        val desviadoAhora = fueraSeguidas >= config.actualizacionesParaDesvio
        val nuevoDesvio = desviadoAhora && !desviado
        desviado = desviadoAhora

        // --- Esquina reconocida (tiene prioridad sobre la corrección lateral).
        val referencia = if (config.usarGirosComoReferencia && !desviado) reconocerEsquina() else null

        // --- Corrección lateral: dentro del corredor, en el interior del tramo y
        // caminando a lo largo de él (en cualquiera de los dos sentidos).
        val desalineacion = abs(AngleMath.difference(ruta.tramos[proyeccion.tramo].rumboGrados, rumbo))
        val alineado = desalineacion <= config.alineacionMaxima ||
            desalineacion >= 180.0 - config.alineacionMaxima
        val correccion = if (
            referencia == null && !desviado && alineado &&
            errorLateral <= config.anchoCorredor &&
            proyeccion.t > 0.05 && proyeccion.t < 0.95
        ) {
            Pair(
                (proyeccion.x - posicion.x) * config.gananciaCorreccion,
                (proyeccion.y - posicion.y) * config.gananciaCorreccion,
            )
        } else {
            null
        }

        // --- Llegada.
        val destino = ruta.destino
        val alDestino = hypot(posicion.x - destino.x, posicion.y - destino.y)
        val restante = (total - progresoM).coerceAtLeast(0.0)
        if (!desviado && nivel == destino.nivel &&
            (alDestino <= config.radioLlegada || (tramoActual == ruta.tramos.lastIndex && restante <= config.radioLlegada))
        ) {
            llegada = true
        }

        // --- Avisos.
        val avisos = mutableListOf<Indicacion>()
        for (ind in ruta.indicaciones) {
            if (ind.orden in anunciadas) continue
            if (ind.tipo == TipoIndicacion.LLEGADA) {
                if (llegada) {
                    anunciadas += ind.orden
                    avisos += ind
                }
                continue
            }
            val faltan = ind.enM - progresoM
            if (faltan <= config.distanciaAviso) {
                anunciadas += ind.orden
                // Una maniobra ya muy atrás (el progreso saltó por encima de
                // ella) no se anuncia: llegaría tarde y confundiría.
                if (faltan >= -config.distanciaAviso) avisos += ind
            }
        }

        // La siguiente es la próxima maniobra que todavía está POR DELANTE, esté
        // anunciada o no: a metro y medio del giro, lo que hay que mostrar sigue
        // siendo el giro, no lo que viene después.
        val siguiente = ruta.indicaciones.firstOrNull {
            it.tipo != TipoIndicacion.INICIO && it.enM > progresoM + 0.5
        } ?: ruta.indicaciones.lastOrNull()?.takeIf { !llegada }

        return Actualizacion(
            progresoM = progresoM,
            restanteM = if (llegada) 0.0 else restante,
            tramoActual = tramoActual,
            errorLateralM = errorLateral,
            posicionEnRuta = Posicion(proyeccion.x, proyeccion.y, posicion.z),
            correccion = correccion,
            referencia = referencia,
            siguienteIndicacion = if (llegada) null else siguiente,
            distanciaASiguienteM = siguiente?.let { (it.enM - progresoM).coerceAtLeast(0.0) }.takeIf { !llegada },
            avisos = avisos,
            desviado = desviado,
            nuevoDesvio = nuevoDesvio,
            llegada = llegada,
        )
    }

    // ---------- Referencia de rumbo ----------

    /**
     * Rumbo del pasillo por el que va el usuario, para el corrector de rumbo por
     * tramo recto ([pe.pucp.aura.algoritmo.indoor.CorrectorRumboTramo]).
     *
     * null si no hay una referencia confiable: ruta terminada, usuario
     * desviado, escalera o ascensor, más lejos del tramo que el umbral de
     * desvío, o a menos de [Config.margenReferenciaRumbo] de una esquina.
     */
    fun rumboDeReferencia(p: Posicionado, nivel: Int): Double? {
        if (llegada || desviado || ruta.tramos.isEmpty()) return null
        val tramo = ruta.tramos[tramoActual]
        if (tramo.vertical) return null
        if (ruta.puntos[tramo.desde].nivel != nivel) return null
        val pr = proyectar(tramoActual, p)
        if (pr.distancia > config.umbralDesvio) return null
        val largo = tramo.horizontalM
        if (pr.t * largo < config.margenReferenciaRumbo ||
            (1 - pr.t) * largo < config.margenReferenciaRumbo
        ) return null
        return tramo.rumboGrados
    }

    // ---------- Emparejamiento ----------

    private data class Proyeccion(
        val tramo: Int, val t: Double, val x: Double, val y: Double,
        val distancia: Double, val progreso: Double,
    )

    private fun emparejar(p: Posicionado, nivel: Int): Proyeccion {
        val desde = (tramoActual - 1).coerceAtLeast(0)
        val hasta = (tramoActual + 2).coerceAtMost(ruta.tramos.lastIndex)
        // Las escaleras tienen recorrido en planta y se emparejan como cualquier
        // tramo: si se excluyeran, al subir el usuario se alejaría del pasillo
        // de abajo y se le daría por desviado. Sólo el ascensor, sin recorrido
        // en planta, se resuelve aparte por el cambio de piso.
        val candidatos = (desde..hasta).filter { !esAscensor(ruta.tramos[it]) }
            .ifEmpty { listOf(tramoActual) }

        return candidatos.map { i -> proyectar(i, p) }.minBy { pr ->
            val t = ruta.tramos[pr.tramo]
            val tocaPiso = ruta.puntos[t.desde].nivel == nivel || ruta.puntos[t.hacia].nivel == nivel
            pr.distancia +
                (if (tocaPiso) 0.0 else config.penalizacionOtroPiso) +
                // Retroceder de tramo cuesta un poco: evita oscilar en una esquina.
                (if (pr.tramo < tramoActual) 1.0 else 0.0)
        }
    }

    private fun proyectar(i: Int, p: Posicionado): Proyeccion {
        val tramo = ruta.tramos[i]
        val a = ruta.puntos[tramo.desde]
        val b = ruta.puntos[tramo.hacia]
        val dx = b.x - a.x
        val dy = b.y - a.y
        val largo2 = dx * dx + dy * dy
        val t = if (largo2 < 1e-9) 0.0 else (((p.x - a.x) * dx + (p.y - a.y) * dy) / largo2).coerceIn(0.0, 1.0)
        val qx = a.x + t * dx
        val qy = a.y + t * dy
        return Proyeccion(i, t, qx, qy, hypot(p.x - qx, p.y - qy), tramo.inicioM + t * tramo.distanciaM)
    }

    private fun avanzarAscensores(nivel: Int, p: Posicionado) {
        while (tramoActual < ruta.tramos.lastIndex) {
            val siguiente = ruta.tramos[tramoActual + 1]
            val actual = ruta.tramos[tramoActual]
            val ascensor = when {
                esAscensor(actual) -> tramoActual
                esAscensor(siguiente) -> tramoActual + 1
                else -> return
            }
            if (!alcanzado(ruta.tramos[ascensor], nivel, p)) return
            tramoActual = (ascensor + 1).coerceAtMost(ruta.tramos.lastIndex)
        }
    }

    private fun esAscensor(t: Tramo) = t.vertical && t.horizontalM < 1.0

    private fun alcanzado(tramo: Tramo, nivel: Int, p: Posicionado): Boolean {
        val llegadaTramo = ruta.puntos[tramo.hacia]
        return if (tramo.cambioNivel != 0) nivel == llegadaTramo.nivel
        else abs(p.z - llegadaTramo.z) < 0.8
    }

    // ---------- Esquinas ----------

    private fun registrarRumbo(t: Double, rumbo: Double, p: Posicionado) {
        historial.addLast(MuestraRumbo(t, rumbo, p.x, p.y))
        val horizonte = config.ventanaGiro + config.estabilidadGiro + 1.0
        while (historial.isNotEmpty() && t - historial.first().t > horizonte) historial.removeFirst()
    }

    private fun reconocerEsquina(): Referencia? {
        if (historial.size < 4) return null
        val ahora = historial.last()
        val inicioVentana = ahora.t - config.ventanaGiro - config.estabilidadGiro
        val antes = historial.firstOrNull { it.t >= inicioVentana } ?: return null
        if (ahora.t - antes.t < config.ventanaGiro * 0.6) return null

        // El rumbo tiene que haberse asentado después del giro.
        val estables = historial.filter { it.t >= ahora.t - config.estabilidadGiro }
        if (estables.size < 2) return null
        if (estables.any { abs(AngleMath.difference(it.rumbo, ahora.rumbo)) > 15.0 }) return null

        val giroUsuario = AngleMath.difference(antes.rumbo, ahora.rumbo)
        if (abs(giroUsuario) < config.giroMinimoReferencia) return null

        val esquina = ruta.indicaciones
            .filter { it.puntoIndice !in esquinasUsadas && esGiro(it.tipo) }
            .filter { abs(it.giroGrados) >= config.giroMinimoReferencia }
            .filter { sign(it.giroGrados) == sign(giroUsuario) }
            .filter { abs(it.giroGrados - giroUsuario) <= config.margenAngularReferencia }
            .filter { abs(it.enM - progresoM) <= config.ventanaReferencia }
            // Umbral absoluto: el usuario venía con el rumbo del pasillo de
            // entrada y salió con el del pasillo de salida. Sin esto, la vuelta
            // de un esquive (rumbo −70° → 0°: "giro" de +70°) pasaba por la
            // esquina siguiente y movía el PDR varios metros.
            .filter { !config.validarRumboEsquina || rumbosDeEsquinaCoinciden(it, antes.rumbo, ahora.rumbo) }
            .minByOrNull { abs(it.enM - progresoM) }
            ?: return null

        // Dónde giró el usuario según el PDR: entre la última muestra que aún
        // se parece al rumbo de antes y la primera que ya se parece al de
        // después. (Buscar "la muestra con rumbo intermedio" falla con un giro
        // brusco, que no tiene ninguna, y cae en cualquier punto del pasillo.)
        val muestras = historial.filter { it.t >= antes.t }
        val i = muestras.indexOfFirst {
            abs(AngleMath.difference(it.rumbo, ahora.rumbo)) < abs(AngleMath.difference(it.rumbo, antes.rumbo))
        }
        if (i < 0) return null
        val despues = muestras[i]
        val previa = muestras.getOrNull(i - 1) ?: despues
        val giroX = (previa.x + despues.x) / 2
        val giroY = (previa.y + despues.y) / 2

        val punto = ruta.puntos[esquina.puntoIndice]
        esquinasUsadas += esquina.puntoIndice
        // Olvidar el giro ya usado para no reconocerlo dos veces.
        historial.clear()
        return Referencia(punto, punto.x - giroX, punto.y - giroY, previa.t)
    }

    /**
     * ¿El rumbo antes y después del giro coincide con el de los pasillos de
     * entrada y salida de la esquina, dentro de [Config.margenAngularReferencia]?
     */
    private fun rumbosDeEsquinaCoinciden(esquina: Indicacion, rumboAntes: Double, rumboDespues: Double): Boolean {
        val salida = esquina.rumboGrados
        val entrada = AngleMath.normalize(salida - esquina.giroGrados)
        return abs(AngleMath.difference(entrada, rumboAntes)) <= config.margenAngularReferencia &&
            abs(AngleMath.difference(salida, rumboDespues)) <= config.margenAngularReferencia
    }

    /**
     * Sólo las esquinas de la ruta. INICIO no cuenta: su giro es respecto de
     * hacia dónde miraba el usuario al pedir la ruta, no una esquina del pasillo.
     */
    private fun esGiro(tipo: TipoIndicacion) = when (tipo) {
        TipoIndicacion.GIRO_LIGERO_DERECHA, TipoIndicacion.GIRO_DERECHA, TipoIndicacion.GIRO_CERRADO_DERECHA,
        TipoIndicacion.GIRO_LIGERO_IZQUIERDA, TipoIndicacion.GIRO_IZQUIERDA, TipoIndicacion.GIRO_CERRADO_IZQUIERDA,
        -> true
        else -> false
    }
}
