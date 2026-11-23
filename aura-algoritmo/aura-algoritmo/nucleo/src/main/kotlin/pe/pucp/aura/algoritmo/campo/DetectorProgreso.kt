package pe.pucp.aura.algoritmo.campo

import kotlinx.serialization.Serializable
import kotlin.math.max

/** Qué tan seguro está el sistema de que la persona va bien. */
@Serializable
enum class Confianza {
    /** Avanza hacia el destino dentro del área caminable. No se dice nada. */
    EN_RUTA,
    /** Algo no cuadra pero todavía puede ser ruido. No se dice nada; se vigila. */
    DUDOSO,
    /** Se perdió progreso de forma sostenida. Se avisa una vez. */
    DESVIADO,
}

/**
 * Desvío entendido como **pérdida de progreso**, no como distancia a una línea.
 *
 * En cada paso de longitud L el progreso es η = (T_antes − T_después) / L:
 * vale 1 si el paso fue directo al destino, 0 si fue de costado y −1 si se
 * alejó. Una suma acumulada (CUSUM de Page, 1954) junta la falta de progreso
 *
 *     S ← max(0, S + (κ − η) · L)
 *
 * y declara desvío cuando S supera h metros. Con κ = 0.3, caminar en
 * cualquier dirección que acerque al menos un 30 % no acumula nada; esquivar
 * a alguien acumula poco y se descarga solo; caminar en sentido contrario
 * acumula 1.3 m por metro y se detecta en unos 4 m.
 *
 * Además se vigila la distancia fuera del área caminable, que en un mapa con
 * anchos medidos indica que la posición estimada ya no es creíble.
 */
class DetectorProgreso(var config: Config = Config()) {

    data class Config(
        /** Progreso mínimo que no acumula. */
        val kappa: Double = 0.3,
        /** Pérdida acumulada que declara desvío. (m) */
        val umbralDesvio: Double = 5.0,
        /** Pérdida acumulada a partir de la cual el estado es dudoso. (m) */
        val umbralDuda: Double = 2.0,
        /** Pérdida acumulada por debajo de la cual se vuelve a "en ruta". (m) */
        val umbralRecuperado: Double = 1.0,
        /** Distancia fuera del área caminable que vuelve dudoso el estado. (m) */
        val fueraDuda: Double = 1.0,
        /** Distancia fuera del área caminable que, sostenida, declara desvío. (m) */
        val fueraDesvio: Double = 3.0,
        /** Pasos seguidos fuera para declarar desvío. */
        val pasosFuera: Int = 3,
        /** Pasos seguidos bien para volver a "en ruta" tras un desvío. */
        val pasosRecuperacion: Int = 3,
        /** Recorte del progreso de un paso, contra saltos del PDR por anclajes. */
        val progresoMaximo: Double = 1.5,
    )

    data class Resultado(
        val confianza: Confianza,
        /** Pérdida de progreso acumulada. (m) */
        val perdidaM: Double,
        /** Progreso del último paso (−1 a 1 aprox.). */
        val progreso: Double,
        /** true sólo en el paso en que se pasa a DESVIADO. */
        val nuevoDesvio: Boolean,
        /** true sólo en el paso en que se vuelve a EN_RUTA desde DESVIADO. */
        val recuperado: Boolean,
    )

    var confianza: Confianza = Confianza.EN_RUTA
        private set
    var perdida: Double = 0.0
        private set
    private var tAnterior: Double? = null
    private var fueraSeguidos = 0
    private var bienSeguidos = 0

    fun reiniciar() {
        confianza = Confianza.EN_RUTA
        perdida = 0.0
        tAnterior = null
        fueraSeguidos = 0
        bienSeguidos = 0
    }

    /**
     * Tras un salto de posición conocido (anclaje, «Estoy aquí», letrero) el
     * T anterior ya no sirve para medir el paso siguiente.
     */
    fun olvidarPosicionAnterior() {
        tAnterior = null
    }

    /**
     * @param t distancia caminable al destino tras el paso. (m)
     * @param fueraM distancia hasta el área caminable. (m)
     * @param longitudPaso longitud del paso. (m)
     */
    fun alPaso(t: Double, fueraM: Double, longitudPaso: Double): Resultado {
        val c = config
        val anterior = tAnterior
        tAnterior = t
        val progreso = if (anterior == null || !anterior.isFinite() || !t.isFinite() || longitudPaso <= 1e-3) {
            1.0
        } else {
            ((anterior - t) / longitudPaso).coerceIn(-c.progresoMaximo, c.progresoMaximo)
        }
        val l = if (anterior == null) 0.0 else longitudPaso
        perdida = max(0.0, perdida + (c.kappa - progreso) * l)
        fueraSeguidos = if (fueraM >= c.fueraDesvio) fueraSeguidos + 1 else 0

        val antes = confianza
        val desviado = perdida >= c.umbralDesvio || fueraSeguidos >= c.pasosFuera
        val bien = perdida < c.umbralRecuperado && fueraM < c.fueraDuda
        bienSeguidos = if (bien) bienSeguidos + 1 else 0

        confianza = when (antes) {
            Confianza.DESVIADO -> if (bienSeguidos >= c.pasosRecuperacion) Confianza.EN_RUTA else Confianza.DESVIADO
            else -> when {
                desviado -> Confianza.DESVIADO
                perdida >= c.umbralDuda || fueraM >= c.fueraDuda -> Confianza.DUDOSO
                else -> Confianza.EN_RUTA
            }
        }
        return Resultado(
            confianza = confianza,
            perdidaM = perdida,
            progreso = progreso,
            nuevoDesvio = antes != Confianza.DESVIADO && confianza == Confianza.DESVIADO,
            recuperado = antes == Confianza.DESVIADO && confianza == Confianza.EN_RUTA,
        )
    }
}
