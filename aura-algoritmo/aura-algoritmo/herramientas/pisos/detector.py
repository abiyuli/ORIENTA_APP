"""Gemelo en Python de DetectorAscensorInercial.kt (misma lógica, para probar con
CSV de Phyphox en la computadora). Mantener ambos iguales."""
import math
from collections import deque


class Config:
    tau_filtro = 0.25        # s, pasa-bajos (Phyphox promedia; aquí EMA)
    ventana_ruido = 1.0      # s
    ruido_quieto = 0.12      # m/s² (desv. estándar) = cuerpo quieto, sin caminar
    ruido_crucero = 0.18     # m/s² tolerado durante el viaje del ascensor
    umbral_pulso = 0.22      # m/s²
    pulso_min = 0.6          # s
    pulso_max = 4.0          # s
    viaje_max = 45.0         # s
    tau_sesgo = 3.0          # s, aprendizaje del sesgo estando quieto
    altura_min = 2.2         # m, menos no es un piso
    altura_max = 60.0        # m
    crucero_min = 1.0        # s a velocidad constante (lo que no tiene un balanceo)
    residuo_vel_max = 0.5    # fracción de la velocidad máxima al terminar
    enfriamiento = 5.0       # s sin eventos después de uno


class Detector:
    REPOSO, PULSO1, CRUCERO, PULSO2 = range(4)

    def __init__(self, cfg=None):
        self.c = cfg or Config()
        self.reset()

    def reset(self):
        self.af = 0.0
        self.sesgo = 0.0
        self.sesgo_listo = False
        self.ventana = deque()  # (t, a)
        self.suma = 0.0
        self.suma2 = 0.0
        self.estado = self.REPOSO
        self.t_fase = 0.0
        self.t_inicio = 0.0
        self.signo = 0
        self.v = 0.0
        self.h = 0.0
        self.vmax = 0.0
        self.t_ultimo_evento = -1e9
        self.t_quieto = 0.0
        self.t_ultimo_quieto = -1e9
        self.t_vibrando = 0.0

    def _ruido(self, t, a):
        self.ventana.append((t, a)); self.suma += a; self.suma2 += a * a
        while self.ventana and t - self.ventana[0][0] > self.c.ventana_ruido:
            _, x = self.ventana.popleft(); self.suma -= x; self.suma2 -= x * x
        n = len(self.ventana)
        if n < 5:
            return 1e9
        m = self.suma / n
        return math.sqrt(max(0.0, self.suma2 / n - m * m))

    def _abortar(self):
        self.estado = self.REPOSO
        self.v = self.h = self.vmax = 0.0

    def process(self, a, dt, t):
        """a = aceleración vertical lineal (m/s², sin g). Devuelve metros o None."""
        if not (0 < dt < 0.5) or not math.isfinite(a):
            return None
        c = self.c
        alfa = dt / (c.tau_filtro + dt)
        self.af += alfa * (a - self.af)
        # Vibración = lo que queda tras el pasa-bajos (caminar, bus); no cuenta
        # el escalón lento del arranque del ascensor.
        ruido = self._ruido(t, a - self.af)
        quieto = ruido < c.ruido_quieto
        if quieto:
            self.t_ultimo_quieto = t
        x = self.af - self.sesgo

        if self.estado == self.REPOSO:
            # Sesgo: solo se aprende quieto y sin pulso en curso.
            if quieto and abs(x) < c.umbral_pulso:
                self.t_quieto += dt
                b = dt / (c.tau_sesgo + dt)
                self.sesgo += b * (self.af - self.sesgo)
                if self.t_quieto > 1.5:
                    self.sesgo_listo = True
            else:
                self.t_quieto = 0.0
            if (self.sesgo_listo and t - self.t_ultimo_quieto < 1.0 and abs(x) > c.umbral_pulso
                    and t - self.t_ultimo_evento > c.enfriamiento):
                self.estado = self.PULSO1
                self.signo = 1 if x > 0 else -1
                self.t_fase = self.t_inicio = t
                self.v = x * dt; self.h = 0.0; self.vmax = abs(self.v); self.t_vibrando = 0.0
            return None

        # Integración (solo dentro de un evento: corto, deriva acotada).
        self.v += x * dt
        self.h += self.v * dt
        self.vmax = max(self.vmax, abs(self.v))
        # Vibración sostenida (caminar, bus) = no es ascensor. Un transitorio
        # corto (el propio arranque) se tolera.
        self.t_vibrando = self.t_vibrando + dt if ruido > c.ruido_crucero else 0.0
        if t - self.t_inicio > c.viaje_max or self.t_vibrando > 0.8:
            self._abortar(); return None

        if self.estado == self.PULSO1:
            if x * self.signo < c.umbral_pulso * 0.5:
                d = t - self.t_fase
                if d < c.pulso_min:
                    self._abortar(); return None   # golpe corto (bache, paso)
                self.estado = self.CRUCERO; self.t_fase = t; self.t_plano = 0.0; self.t_plano_max = 0.0; self.suma_abs_crucero = 0.0
            elif t - self.t_fase > c.pulso_max:
                self._abortar()
            return None

        if self.estado == self.CRUCERO:
            self.suma_abs_crucero += abs(x) * dt
            if abs(x) > c.umbral_pulso * 0.3:
                self.t_plano = 0.0
            else:
                self.t_plano += dt
                self.t_plano_max = max(self.t_plano_max, self.t_plano)
            if x * self.signo < -c.umbral_pulso:
                t_crucero = max(t - self.t_fase, dt)
                if (self.t_plano_max < c.crucero_min or
                        self.suma_abs_crucero / t_crucero > c.umbral_pulso * 0.4):
                    self._abortar(); return None   # vaivén, no viaje
                self.estado = self.PULSO2; self.t_fase = t
            elif x * self.signo > c.umbral_pulso:
                self._abortar()                    # otro arranque igual: no es ascensor
            return None

        if self.estado == self.PULSO2:
            if x * self.signo > -c.umbral_pulso * 0.5:
                d = t - self.t_fase
                if d < c.pulso_min:
                    return None                    # puede seguir frenando
                T = t - self.t_inicio
                # ZUPT: al final la velocidad real es 0 → corregir deriva lineal.
                h = self.h - self.v * T / 2.0
                residuo = abs(self.v) / max(self.vmax, 1e-6)
                self._abortar()
                if residuo > c.residuo_vel_max:
                    return None
                if c.altura_min <= abs(h) <= c.altura_max:
                    self.t_ultimo_evento = t
                    return h
            elif t - self.t_fase > c.pulso_max:
                self._abortar()
            return None
        return None
