package pe.pucp.aura.algoritmo.indoor

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.sqrt

/**
 * Cambio de piso SIN barómetro, solo para el ascensor.
 *
 * Reemplaza a AccelerometerLevelDetector, que integraba la aceleración vertical
 * todo el tiempo: el error crecía sin límite y en la prueba de campo del
 * 7/10/2026 marcó 5 pisos en 3 minutos estando quieta en la estación UNI y 30
 * pisos al final del viaje en bus (cambios de hasta 0,3 m contaban como piso).
 *
 * Ideas tomadas de Phyphox (phyphox-android y su experimento "Ascensor"), sin
 * copiar código (es GPL-3.0):
 *  - Phyphox nunca saca la altura integrando el acelerómetro: usa el
 *    barómetro, promediado a 1 Hz y relativo al inicio. Aquí, sin barómetro,
 *    solo se integra DENTRO de un viaje corto de ascensor (≤ 45 s), con la
 *    velocidad puesta a cero al terminar (ZUPT), y nunca de forma continua.
 *  - Promediar antes de usar la señal (pasa-bajos) y medir el ruido aparte.
 *
 * Firma de un viaje de ascensor (máquina de estados):
 *   quieto → pulso de arranque (≥ 0,6 s) → crucero plano (≥ 1 s, sin vibrar)
 *   → pulso de frenado de signo contrario → altura = ∫∫a con corrección ZUPT.
 * Caminar, el bus, sentarse o mover el celular no tienen esa forma y se
 * descartan. Las escaleras (fijas o mecánicas) NO se detectan: sin barómetro
 * no hay forma confiable; ver la nota al final.
 *
 * Gemelo en Python: herramientas/pisos/detector.py (misma lógica, para probar
 * con los CSV de Phyphox). Si cambias uno, cambia el otro.
 */
class DetectorAscensorInercial(val config: Config = Config()) {

    data class Config(
        /** Pasa-bajos de la aceleración. (s) */
        val tauFiltro: Double = 0.25,
        /** Ventana para medir la vibración. (s) */
        val ventanaRuido: Double = 1.0,
        /** Desviación de la vibración por debajo de la cual el cuerpo está quieto. (m/s²) */
        val ruidoQuieto: Double = 0.12,
        /** Vibración tolerada durante el viaje. (m/s²) */
        val ruidoCrucero: Double = 0.18,
        /** Aceleración mínima del arranque y del frenado. (m/s²) */
        val umbralPulso: Double = 0.22,
        val pulsoMin: Double = 0.6,
        val pulsoMax: Double = 4.0,
        val viajeMax: Double = 45.0,
        /** Aprendizaje del sesgo del sensor estando quieto. (s) */
        val tauSesgo: Double = 3.0,
        /** Menos que esto no es un piso. (m) */
        val alturaMin: Double = 2.2,
        val alturaMax: Double = 60.0,
        /** Tramo a velocidad constante que debe tener el viaje. (s) */
        val cruceroMin: Double = 1.0,
        /** Velocidad que puede quedar al final, como fracción de la máxima. */
        val residuoVelMax: Double = 0.5,
        /** Tiempo sin eventos después de uno. (s) */
        val enfriamiento: Double = 5.0,
        /** Vibración sostenida que cancela un viaje (caminar, bus). (s) */
        val vibracionMax: Double = 0.8,
    )

    private enum class Fase { REPOSO, PULSO1, CRUCERO, PULSO2 }

    private var af = 0.0
    private var sesgo = 0.0
    private var sesgoListo = false
    private val ventanaT = ArrayDeque<Double>()
    private val ventanaA = ArrayDeque<Double>()
    private var suma = 0.0
    private var suma2 = 0.0
    private var fase = Fase.REPOSO
    private var tFase = 0.0
    private var tInicio = 0.0
    private var signo = 0
    private var v = 0.0
    private var h = 0.0
    private var vmax = 0.0
    private var tUltimoEvento = -1e9
    private var tQuieto = 0.0
    private var tUltimoQuieto = -1e9
    private var tVibrando = 0.0
    private var tPlano = 0.0
    private var tPlanoMax = 0.0
    private var sumaAbsCrucero = 0.0

    /** true mientras parece estar en un viaje de ascensor (para depurar). */
    val enViaje: Boolean get() = fase != Fase.REPOSO

    fun reset() {
        af = 0.0; sesgo = 0.0; sesgoListo = false
        ventanaT.clear(); ventanaA.clear(); suma = 0.0; suma2 = 0.0
        fase = Fase.REPOSO; tFase = 0.0; tInicio = 0.0; signo = 0
        v = 0.0; h = 0.0; vmax = 0.0
        tUltimoEvento = -1e9; tQuieto = 0.0; tUltimoQuieto = -1e9; tVibrando = 0.0
        tPlano = 0.0; tPlanoMax = 0.0; sumaAbsCrucero = 0.0
    }

    private fun ruido(t: Double, a: Double): Double {
        ventanaT.addLast(t); ventanaA.addLast(a); suma += a; suma2 += a * a
        while (ventanaT.isNotEmpty() && t - ventanaT.first() > config.ventanaRuido) {
            ventanaT.removeFirst()
            val x = ventanaA.removeFirst()
            suma -= x; suma2 -= x * x
        }
        val n = ventanaA.size
        if (n < 5) return 1e9
        val m = suma / n
        return sqrt(max(0.0, suma2 / n - m * m))
    }

    private fun abortar() {
        fase = Fase.REPOSO
        v = 0.0; h = 0.0; vmax = 0.0
    }

    /**
     * @param aVertical aceleración vertical lineal (sin g). (m/s²)
     * @param dt tiempo desde la muestra anterior. (s)
     * @param t marca de tiempo. (s)
     * @return metros subidos (+) o bajados (−) al terminar un viaje, o null.
     */
    fun process(aVertical: Double, dt: Double, t: Double): Double? {
        if (!(dt > 0 && dt < 0.5) || !aVertical.isFinite()) return null
        val c = config
        af += dt / (c.tauFiltro + dt) * (aVertical - af)
        // Vibración = lo que queda tras el pasa-bajos (caminar, bus).
        val r = ruido(t, aVertical - af)
        val quieto = r < c.ruidoQuieto
        if (quieto) tUltimoQuieto = t
        val x = af - sesgo

        if (fase == Fase.REPOSO) {
            if (quieto && abs(x) < c.umbralPulso) {
                tQuieto += dt
                sesgo += dt / (c.tauSesgo + dt) * (af - sesgo)
                if (tQuieto > 1.5) sesgoListo = true
            } else {
                tQuieto = 0.0
            }
            if (sesgoListo && t - tUltimoQuieto < 1.0 && abs(x) > c.umbralPulso &&
                t - tUltimoEvento > c.enfriamiento
            ) {
                fase = Fase.PULSO1
                signo = if (x > 0) 1 else -1
                tFase = t; tInicio = t
                v = x * dt; h = 0.0; vmax = abs(v); tVibrando = 0.0
            }
            return null
        }

        // Integración solo dentro de un viaje: corto, deriva acotada.
        v += x * dt
        h += v * dt
        vmax = max(vmax, abs(v))
        tVibrando = if (r > c.ruidoCrucero) tVibrando + dt else 0.0
        if (t - tInicio > c.viajeMax || tVibrando > c.vibracionMax) {
            abortar(); return null
        }

        when (fase) {
            Fase.PULSO1 -> {
                if (x * signo < c.umbralPulso * 0.5) {
                    if (t - tFase < c.pulsoMin) { abortar(); return null } // golpe corto
                    fase = Fase.CRUCERO; tFase = t
                    tPlano = 0.0; tPlanoMax = 0.0; sumaAbsCrucero = 0.0
                } else if (t - tFase > c.pulsoMax) {
                    abortar()
                }
            }
            Fase.CRUCERO -> {
                sumaAbsCrucero += abs(x) * dt
                if (abs(x) > c.umbralPulso * 0.3) {
                    tPlano = 0.0
                } else {
                    tPlano += dt
                    tPlanoMax = max(tPlanoMax, tPlano)
                }
                if (x * signo < -c.umbralPulso) {
                    val tCrucero = max(t - tFase, dt)
                    if (tPlanoMax < c.cruceroMin || sumaAbsCrucero / tCrucero > c.umbralPulso * 0.4) {
                        abortar(); return null // vaivén del celular, no viaje
                    }
                    fase = Fase.PULSO2; tFase = t
                } else if (x * signo > c.umbralPulso) {
                    abortar() // otro arranque en el mismo sentido
                }
            }
            Fase.PULSO2 -> {
                if (x * signo > -c.umbralPulso * 0.5) {
                    if (t - tFase < c.pulsoMin) return null // puede seguir frenando
                    val duracion = t - tInicio
                    // ZUPT: al llegar la velocidad real es 0 → quitar deriva lineal.
                    val altura = h - v * duracion / 2.0
                    val residuo = abs(v) / max(vmax, 1e-6)
                    abortar()
                    if (residuo > c.residuoVelMax) return null
                    if (abs(altura) in c.alturaMin..c.alturaMax) {
                        tUltimoEvento = t
                        return altura
                    }
                } else if (t - tFase > c.pulsoMax) {
                    abortar()
                }
            }
            Fase.REPOSO -> Unit
        }
        return null
    }
}

/*
 * NOTA — escaleras sin barómetro: no se pueden medir con el acelerómetro de un
 * celular en la mano (subir y bajar escalones se parece a caminar). Opciones:
 *  1. Si el mapa de la estación tiene un punto "escalera", usar el mapa: al
 *     pasar por ese punto en la ruta, cambiar de piso según el mapa.
 *  2. Pedir confirmación ("¿Ya subiste? toca para confirmar").
 *  3. En celulares CON barómetro, usar el detector barométrico (como Phyphox):
 *     altura = 44330,8 × (1 − (p/p0)^0,1903), promediada a 1 Hz.
 */
