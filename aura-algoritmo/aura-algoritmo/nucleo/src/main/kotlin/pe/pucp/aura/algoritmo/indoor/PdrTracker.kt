package pe.pucp.aura.algoritmo.indoor

import pe.pucp.aura.algoritmo.comun.Posicion
import pe.pucp.aura.algoritmo.comun.Posicionado
import kotlin.math.cos
import kotlin.math.roundToInt
import kotlin.math.sin

/**
 * Navegación inercial peatonal (Pedestrian Dead Reckoning): acumula la posición
 * relativa al origen de la zona a partir de los eventos de paso (longitud +
 * rumbo), y mantiene la altura y el número de piso.
 *
 * Es el equivalente local de lo que, en el sistema completo del PDF, la
 * Raspberry Pi reconstruye a partir de los eventos que le llegan por BLE.
 *
 * Reparto de responsabilidades en el eje Z:
 *
 *  - [actualizarAltura] la recibe de forma continua desde [AltitudeFusion]
 *    cuando el equipo tiene barómetro. Es el camino normal;
 *  - [aplicarCambioNivel] la mueve a saltos, y sólo se usa como respaldo en
 *    equipos sin barómetro, donde no hay señal continua de la que tirar;
 *  - [registrarCambioNivel] no toca la altura: sólo lleva la cuenta del piso,
 *    que es lo que se exporta en `Punto.nivel`.
 */
class PdrTracker {

    var posicion: Posicion = Posicion.ORIGEN
        private set

    var origenFijado: Boolean = false
        private set

    /** Número de piso respecto del origen de la zona. 0 = el del origen. */
    var nivel: Int = 0
        private set

    /** Traza del recorrido, útil para dibujar el camino andado. */
    private val _traza = mutableListOf<Posicion>()
    val traza: List<Posicion> get() = _traza.toList()

    /** Fija el (0,0,0) de la zona en el punto donde está parado el usuario. */
    fun fijarOrigen() {
        posicion = Posicion.ORIGEN
        origenFijado = true
        nivel = 0
        _traza.clear()
        _traza.add(Posicion.ORIGEN)
    }

    /**
     * Arranca el seguimiento en un punto conocido distinto del origen.
     *
     * Es lo que necesita la navegación: el usuario no entra siempre por el
     * (0,0,0) de la zona, sino por la puerta que sea, y desde ahí el PDR tiene
     * que acumular en las coordenadas del mapa ya levantado.
     */
    fun fijarEn(punto: Posicionado, nivelInicial: Int) {
        posicion = Posicion(punto.x, punto.y, punto.z)
        origenFijado = true
        nivel = nivelInicial
        _traza.clear()
        _traza.add(posicion)
    }

    fun reset() {
        posicion = Posicion.ORIGEN
        origenFijado = false
        nivel = 0
        _traza.clear()
    }

    /**
     * Desplaza la posición en el plano sin registrar un paso.
     *
     * Es la realimentación del emparejamiento con el mapa: cuando el usuario va
     * por un pasillo ya mapeado, el error lateral acumulado por el rumbo se
     * corrige llevándolo, poco a poco, hacia el eje del pasillo.
     */
    fun desplazar(dx: Double, dy: Double) {
        if (!origenFijado || !dx.isFinite() || !dy.isFinite()) return
        posicion = posicion.copy(x = posicion.x + dx, y = posicion.y + dy)
    }

    /** Fija el piso directamente, cuando se deduce de la altura contra el mapa. */
    fun fijarNivel(nuevo: Int) {
        if (origenFijado) nivel = nuevo
    }

    /**
     * Aplica un paso: proyecta su longitud sobre el rumbo actual.
     * Rumbo 0° = norte, 90° = este.
     */
    fun aplicarPaso(longitud: Double, rumboGrados: Double) {
        if (!origenFijado) return
        val rad = Math.toRadians(rumboGrados)
        posicion = posicion.copy(
            x = posicion.x + longitud * sin(rad),
            y = posicion.y + longitud * cos(rad),
        )
        _traza.add(posicion)
    }

    /**
     * Altura continua procedente del filtro barométrico-inercial.
     *
     * No se añade a la anterior: **sustituye**. El filtro ya entrega la altura
     * acumulada respecto del origen, así que sumarla acumularía dos veces.
     */
    fun actualizarAltura(z: Double) {
        if (!origenFijado) return
        if (!z.isFinite()) return
        posicion = posicion.copy(z = z)
    }

    /**
     * Aplica un cambio de nivel como salto de altura.
     *
     * Camino de respaldo para equipos sin barómetro, donde la única fuente de
     * desnivel es el episodio detectado por el acelerómetro. Con barómetro la
     * altura llega por [actualizarAltura] y este método no se usa, para no
     * contar dos veces la misma subida.
     */
    fun aplicarCambioNivel(deltaZ: Double) {
        if (!origenFijado) return
        posicion = posicion.copy(z = posicion.z + deltaZ)
        registrarCambioNivel(deltaZ)
        _traza.add(posicion)
    }

    /**
     * Anota un cambio de piso sin tocar la altura.
     *
     * @param deltaZ desnivel del tramo; su signo decide si se sube o se baja, y
     *   su magnitud cuántos pisos, tomando 3 m como altura típica de planta.
     */
    fun registrarCambioNivel(deltaZ: Double, alturaDePlanta: Double = 3.0) {
        if (!origenFijado) return
        if (!deltaZ.isFinite() || alturaDePlanta <= 0) return
        val pisos = (deltaZ / alturaDePlanta).roundToInt()
        nivel += if (pisos != 0) pisos else if (deltaZ > 0) 1 else -1
    }

    /**
     * Corrige la posición cuando el usuario confirma que está parado sobre un
     * punto ya mapeado. Es el anclaje que frena la acumulación de deriva del
     * PDR durante un recorrido largo.
     *
     * La altura se corrige **siempre**, no sólo ante saltos grandes. Antes se
     * dejaba pasar la diferencia pequeña por considerarla ruido de cómo se
     * lleva el celular, pero eso descartaba justo el error que importa: la
     * deriva barométrica por cambio de tiempo es lenta y pequeña en cada
     * instante, y se acumula durante toda la sesión. El anclaje es la única
     * ocasión en que se sabe la altura verdadera; desaprovecharla dejaba la Z
     * a la deriva. La tolerancia pasa a decidir otra cosa: si el desnivel es
     * grande, además se está cambiando de piso, y se anota.
     */
    fun anclarA(punto: Posicionado, toleranciaZ: Double, nivelDelPunto: Int? = null) {
        val salto = punto.z - posicion.z
        posicion = Posicion(x = punto.x, y = punto.y, z = punto.z)
        nivel = nivelDelPunto ?: if (kotlin.math.abs(salto) > toleranciaZ) {
            nivel + (salto / 3.0).roundToInt()
        } else {
            nivel
        }
        _traza.add(posicion)
    }
}
