package pe.pucp.aura.algoritmo.ruta

import kotlinx.serialization.Serializable
import pe.pucp.aura.algoritmo.comun.AngleMath
import pe.pucp.aura.algoritmo.comun.Posicionado
import pe.pucp.aura.algoritmo.mapa.Conexion
import pe.pucp.aura.algoritmo.mapa.Dijkstra
import pe.pucp.aura.algoritmo.mapa.Punto
import pe.pucp.aura.algoritmo.mapa.TipoPunto
import pe.pucp.aura.algoritmo.mapa.Zona
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.hypot

/**
 * Cálculo de ruta sobre el grafo de una zona.
 *
 * Dos modos:
 *
 *  - [entrePuntos]: de un punto guardado a otro. Es lo que pide el frontend
 *    cuando el usuario elige origen y destino en una lista.
 *  - [desdePosicion]: desde donde el PDR dice que está el usuario. Casi nunca
 *    está exactamente sobre un punto guardado, sino a mitad de un pasillo; su
 *    posición se proyecta sobre la conexión más cercana y se inserta en el grafo
 *    como un nodo virtual unido a los dos extremos, cada uno con su parte de la
 *    distancia. Así la ruta puede salir hacia cualquiera de los dos lados,
 *    según convenga, en vez de obligar a volver al último punto por el que se
 *    pasó.
 *
 * El camino mínimo lo resuelve el mismo [Dijkstra] del modo mapeo, sobre el
 * grafo aumentado.
 */
class PlanificadorRuta(var config: Config = Config()) {

    data class Config(
        /** Más lejos que esto de cualquier pasillo, se considera fuera del mapa. (m) */
        val distanciaEngancheMaxima: Double = 10.0,
        /**
         * Velocidad de marcha para estimar el tiempo. (m/s)
         * Por debajo del 1.2–1.4 m/s de un peatón típico: la marcha con bastón
         * por un entorno poco conocido ronda los 0.7–0.9 m/s.
         */
        val velocidadMarcha: Double = 0.8,
        /** Tiempo añadido por cada tramo vertical (escalera, ascensor). (s) */
        val tiempoPorTramoVertical: Double = 15.0,
        /** Desnivel mínimo para tratar un tramo como escalera. (m) */
        val umbralVertical: Double = 1.2,
        val indicaciones: GeneradorIndicaciones.Config = GeneradorIndicaciones.Config(),
    )

    @Serializable
    enum class MotivoSinRuta {
        PUNTO_INEXISTENTE,
        MISMO_PUNTO,
        SIN_CAMINO,
        FUERA_DEL_MAPA,
        SIN_POSICION,
    }

    sealed interface Resultado {
        data class Ok(val ruta: RutaCalculada) : Resultado
        data class Error(val motivo: MotivoSinRuta, val detalle: String) : Resultado
    }

    /** Ruta entre dos puntos guardados. */
    fun entrePuntos(
        centroId: String,
        zona: Zona,
        origenId: String,
        destinoId: String,
        rumboUsuario: Double? = null,
    ): Resultado {
        val origen = zona.punto(origenId)
            ?: return Resultado.Error(MotivoSinRuta.PUNTO_INEXISTENTE, "No existe el punto de origen $origenId.")
        val destino = zona.punto(destinoId)
            ?: return Resultado.Error(MotivoSinRuta.PUNTO_INEXISTENTE, "No existe el punto de destino $destinoId.")
        if (origen.id == destino.id) {
            return Resultado.Error(MotivoSinRuta.MISMO_PUNTO, "El origen y el destino son el mismo punto.")
        }
        val camino = Dijkstra.rutaMinima(zona, origen.id, destino.id)
            ?: return Resultado.Error(
                MotivoSinRuta.SIN_CAMINO,
                "No hay conexiones que unan ${origen.nombre} con ${destino.nombre}.",
            )
        return Resultado.Ok(
            construir(centroId, zona, camino.camino.map { aPuntoRuta(it) }, rumboUsuario, desdePosicion = false)
        )
    }

    /**
     * Ruta desde la posición actual del usuario.
     *
     * @param nivel piso en que está el usuario; sólo se engancha a pasillos de
     *   ese piso, para no proyectarlo sobre el andén de abajo por tener la misma
     *   XY.
     */
    fun desdePosicion(
        centroId: String,
        zona: Zona,
        posicion: Posicionado,
        nivel: Int,
        destinoId: String,
        rumboUsuario: Double? = null,
    ): Resultado {
        val destino = zona.punto(destinoId)
            ?: return Resultado.Error(MotivoSinRuta.PUNTO_INEXISTENTE, "No existe el punto de destino $destinoId.")

        val enganche = engancharAlGrafo(zona, posicion, nivel)
            ?: return Resultado.Error(MotivoSinRuta.SIN_CAMINO, "La zona no tiene conexiones mapeadas.")
        if (enganche.distanciaLateral > config.distanciaEngancheMaxima) {
            return Resultado.Error(
                MotivoSinRuta.FUERA_DEL_MAPA,
                String.format(
                    java.util.Locale.ROOT,
                    "Estás a %.0f m del pasillo mapeado más cercano. Confirma tu posición en un punto conocido.",
                    enganche.distanciaLateral,
                ),
            )
        }

        val a = enganche.a
        val b = enganche.b
        // Sobre (o casi sobre) un extremo: se sale directamente de ese punto.
        val (zonaAumentada, inicioId) = when {
            enganche.t <= 0.02 -> zona to a.id
            enganche.t >= 0.98 -> zona to b.id
            else -> {
                val virtual = Punto(
                    id = ID_VIRTUAL,
                    nombre = "tu posición",
                    tipo = TipoPunto.REFERENCIA,
                    x = enganche.x, y = enganche.y, z = enganche.z,
                    nivel = if (a.nivel == b.nivel) a.nivel else nivel,
                )
                val peso = enganche.conexion.distancia
                zona.copy(
                    puntos = zona.puntos + virtual,
                    conexiones = zona.conexiones + listOf(
                        Conexion(puntoAId = ID_VIRTUAL, puntoBId = a.id, distancia = peso * enganche.t),
                        Conexion(puntoAId = ID_VIRTUAL, puntoBId = b.id, distancia = peso * (1 - enganche.t)),
                    ),
                ) to ID_VIRTUAL
            }
        }

        if (inicioId == destino.id) {
            // Ya encima del destino.
            val p = aPuntoRuta(destino)
            return Resultado.Ok(construir(centroId, zona, listOf(p), rumboUsuario, desdePosicion = true))
        }

        val camino = Dijkstra.rutaMinima(zonaAumentada, inicioId, destino.id)
            ?: return Resultado.Error(
                MotivoSinRuta.SIN_CAMINO,
                "No hay conexiones que lleven desde tu posición hasta ${destino.nombre}.",
            )

        val puntos = camino.camino.mapIndexed { i, p ->
            // El punto de partida se nombra siempre "tu posición", sea virtual o
            // un punto guardado sobre el que el usuario ya está.
            if (i == 0) aPuntoRuta(p).copy(nombre = "tu posición", virtual = p.id == ID_VIRTUAL, id = p.id.takeIf { it != ID_VIRTUAL })
            else aPuntoRuta(p)
        }
        return Resultado.Ok(construir(centroId, zonaAumentada, puntos, rumboUsuario, desdePosicion = true))
    }

    // ---------- Enganche al grafo ----------

    data class Enganche(
        val conexion: Conexion,
        val a: Punto,
        val b: Punto,
        /** Parámetro de la proyección sobre A→B, en [0, 1]. */
        val t: Double,
        val x: Double,
        val y: Double,
        val z: Double,
        /** Distancia de la posición al pasillo. (m) */
        val distanciaLateral: Double,
    )

    /** Proyección de la posición sobre la conexión más cercana del mismo piso. */
    fun engancharAlGrafo(zona: Zona, posicion: Posicionado, nivel: Int): Enganche? {
        val validas = zona.conexiones.mapNotNull { c ->
            val a = zona.punto(c.puntoAId) ?: return@mapNotNull null
            val b = zona.punto(c.puntoBId) ?: return@mapNotNull null
            Triple(c, a, b)
        }
        if (validas.isEmpty()) return null

        // Se prefieren los pasillos de este piso (penalización, no filtro: el
        // cambio de piso puede no haberse registrado aún tras una escalera).
        return validas.map { (c, a, b) -> proyectar(c, a, b, posicion) }
            .minByOrNull { e ->
                e.distanciaLateral + if (e.a.nivel == nivel && e.b.nivel == nivel) 0.0 else PENALIZACION_OTRO_PISO
            }
    }

    private fun proyectar(c: Conexion, a: Punto, b: Punto, p: Posicionado): Enganche {
        val dx = b.x - a.x
        val dy = b.y - a.y
        val largo2 = dx * dx + dy * dy
        val t = if (largo2 < 1e-9) 0.0 else (((p.x - a.x) * dx + (p.y - a.y) * dy) / largo2).coerceIn(0.0, 1.0)
        val qx = a.x + t * dx
        val qy = a.y + t * dy
        val qz = a.z + t * (b.z - a.z)
        return Enganche(c, a, b, t, qx, qy, qz, hypot(p.x - qx, p.y - qy))
    }

    // ---------- Construcción ----------

    private fun construir(
        centroId: String,
        zona: Zona,
        puntos: List<PuntoRuta>,
        rumboUsuario: Double?,
        desdePosicion: Boolean,
    ): RutaCalculada {
        val pesos = HashMap<Pair<String, String>, Double>()
        zona.conexiones.forEach { c ->
            pesos[c.puntoAId to c.puntoBId] = c.distancia
            pesos[c.puntoBId to c.puntoAId] = c.distancia
        }

        val tramos = mutableListOf<Tramo>()
        var acumulado = 0.0
        var rumboPrevio = rumboUsuario ?: 0.0
        for (i in 0 until puntos.size - 1) {
            val a = puntos[i]
            val b = puntos[i + 1]
            val dx = b.x - a.x
            val dy = b.y - a.y
            val dz = b.z - a.z
            val horizontal = hypot(dx, dy)
            val idA = a.id ?: ID_VIRTUAL
            val idB = b.id ?: ID_VIRTUAL
            val distancia = pesos[idA to idB] ?: Math.sqrt(horizontal * horizontal + dz * dz)
            // x crece hacia el este e y hacia el norte: atan2(dx, dy) es el rumbo.
            // En un ascensor no hay desplazamiento horizontal y se conserva el
            // rumbo que se traía.
            val rumbo = if (horizontal > 0.3) AngleMath.fromRadians(atan2(dx, dy)) else rumboPrevio
            val cambioNivel = b.nivel - a.nivel
            val vertical = cambioNivel != 0 ||
                (abs(dz) >= config.umbralVertical && abs(dz) > 0.35 * horizontal)
            tramos += Tramo(
                desde = i, hacia = i + 1,
                distanciaM = distancia,
                rumboGrados = rumbo,
                deltaZ = dz,
                horizontalM = horizontal,
                cambioNivel = cambioNivel,
                inicioM = acumulado,
                vertical = vertical,
            )
            acumulado += distancia
            rumboPrevio = rumbo
        }

        val indicaciones = GeneradorIndicaciones(config.indicaciones).generar(puntos, tramos, rumboUsuario)
        val verticales = tramos.count { it.vertical }

        return RutaCalculada(
            centroId = centroId,
            zonaId = zona.id,
            origen = puntos.first(),
            destino = puntos.last(),
            puntos = puntos,
            tramos = tramos,
            indicaciones = indicaciones,
            distanciaTotalM = acumulado,
            tiempoEstimadoS = acumulado / config.velocidadMarcha + verticales * config.tiempoPorTramoVertical,
            pisos = puntos.map { it.nivel }.distinct(),
            desdePosicionActual = desdePosicion,
        )
    }

    companion object {
        /** Ver SeguidorRuta.Config.penalizacionOtroPiso. (m) */
        private const val PENALIZACION_OTRO_PISO = 3.0

        /** Id interno del nodo virtual; nunca sale hacia el frontend. */
        private const val ID_VIRTUAL = "__posicion_actual__"

        fun aPuntoRuta(p: Punto): PuntoRuta = PuntoRuta(
            id = p.id,
            nombre = p.nombre,
            // Mismo texto que el JSON: el @SerialName de TipoPunto es el nombre en minúsculas.
            tipo = p.tipo.name.lowercase(),
            x = p.x, y = p.y, z = p.z,
            nivel = p.nivel,
        )
    }
}
