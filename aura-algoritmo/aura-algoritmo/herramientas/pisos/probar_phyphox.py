"""Pasa un CSV de Phyphox por el detector de pisos, sin salir a la estación.

Uso:
  python probar_phyphox.py Raw_Data.csv [--presion Pressure.csv] [--tiempos tiempos.csv --inicio 10:02:00]
                           [--hz 50] [--sin-antialias]

- --hz: frecuencia a la que AURA lee el acelerómetro (50 Hz). Phyphox graba más
  rápido; se baja a --hz como lo haría la app. Por defecto con anti-aliasing
  (promedio por bloques, como el "average" de Phyphox: filtrar ANTES de ↓M).
  --sin-antialias toma 1 de cada M muestras: así se ve cuánto empeora la
  vibración del bus "doblada" a frecuencias bajas (aliasing).

- Raw_Data.csv: experimento "Aceleración con g" (NO "sin g"): la gravedad sirve
  para saber dónde es "arriba" aunque el celular esté inclinado.
- Pressure.csv (opcional, si el celular tiene barómetro): da la altura real,
  calculada como en el experimento "Ascensor" de Phyphox.
- tiempos.csv + --inicio: la hoja de la prueba y la hora de reloj en que
  empezó la grabación de Phyphox, para decir qué prueba falló.
"""
import argparse, csv, math, sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from detector import Detector


def leer_csv(ruta):
    with open(ruta, newline='', encoding='utf-8-sig') as f:
        muestra = f.read(2048); f.seek(0)
        sep = '\t' if muestra.count('\t') > muestra.count(',') else (';' if muestra.count(';') > muestra.count(',') else ',')
        filas = list(csv.reader(f, delimiter=sep))
    cab, datos = filas[0], []
    for fila in filas[1:]:
        try:
            datos.append([float(x.replace(',', '.')) if sep == ';' else float(x) for x in fila[:4]])
        except ValueError:
            pass
    return cab, datos


def decimar(datos, hz, antialias=True):
    """Lleva la grabación a `hz` muestras/s (↓M), con o sin filtro anti-aliasing."""
    if not hz or len(datos) < 3:
        return datos
    dur = datos[-1][0] - datos[0][0]
    fs = (len(datos) - 1) / dur if dur > 0 else hz
    M = int(round(fs / hz))
    if M <= 1:
        return datos
    salida = []
    for i in range(0, len(datos) - M + 1, M):
        bloque = datos[i:i + M]
        if antialias:
            salida.append([bloque[0][0]] + [sum(f[k] for f in bloque) / M for k in (1, 2, 3)])
        else:
            salida.append(bloque[0])
    print(f"Grabación a {fs:.0f} Hz → {hz} Hz (↓{M}, {'con' if antialias else 'SIN'} anti-aliasing)")
    return salida


def vertical(datos, tau_g=2.0, t_calib=3.0):
    """Aceleración vertical sin g.

    Dirección de "arriba" = gravedad (pasa-bajos lento); su magnitud se fija con
    los primeros segundos quieto (el protocolo pide 5 s quieto al inicio). Si la
    magnitud también se filtrara, el arranque del ascensor se "comería".
    """
    g = None; t0 = None; salida = []
    t_ini = datos[0][0]
    calib = [math.sqrt(ax * ax + ay * ay + az * az) for t, ax, ay, az in datos if t - t_ini <= t_calib]
    G = sum(calib) / len(calib)
    for t, ax, ay, az in datos:
        if g is None:
            g = [ax, ay, az]; t0 = t; salida.append((t, 0.0)); continue
        dt = max(t - t0, 1e-4); t0 = t
        k = dt / (tau_g + dt)
        g = [g[i] + k * (v - g[i]) for i, v in enumerate((ax, ay, az))]
        ng = math.sqrt(sum(x * x for x in g)) or 9.81
        salida.append((t, (ax * g[0] + ay * g[1] + az * g[2]) / ng - G))
    return salida


def altura_barometro(ruta):
    _, datos = leer_csv(ruta)
    if not datos:
        return []
    p0 = datos[0][1]
    # Igual que Phyphox: h = -44330,8 × ((p/1013,25)^0,1903) relativa al inicio.
    h = lambda p: -44330.769 * (p / 1013.25) ** 0.190294957
    return [(t, h(p) - h(p0)) for t, p, *_ in datos]


def hms(s):
    h, m, x = s.split(':'); return int(h) * 3600 + int(m) * 60 + float(x)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('acel'); ap.add_argument('--presion'); ap.add_argument('--tiempos'); ap.add_argument('--inicio')
    ap.add_argument('--hz', type=float, default=50); ap.add_argument('--sin-antialias', action='store_true')
    a = ap.parse_args()
    _, datos = leer_csv(a.acel)
    datos = decimar(datos, a.hz, antialias=not a.sin_antialias)
    av = vertical(datos)
    d = Detector(); eventos = []; prev = None
    for t, x in av:
        if prev is not None:
            r = d.process(x, t - prev, t)
            if r is not None:
                eventos.append((t, r))
        prev = t
    print(f"{len(av)} muestras, {av[-1][0]:.0f} s. Eventos de piso: {len(eventos)}")
    for t, r in eventos:
        print(f"  t={t:7.1f} s  {'sube' if r > 0 else 'baja'} {abs(r):.1f} m")

    if a.presion:
        hb = altura_barometro(a.presion)
        print("Altura real (barómetro), cada 10 s:")
        sig = 0
        for t, h in hb:
            if t >= sig:
                print(f"  t={t:7.1f} s  h={h:+.1f} m"); sig += 10

    if a.tiempos and a.inicio:
        base = hms(a.inicio)
        with open(a.tiempos, newline='', encoding='utf-8-sig') as f:
            for fila in csv.DictReader(f):
                ini, fin = hms(fila['inicio']) - base, hms(fila['fin']) - base
                dentro = [r for t, r in eventos if ini <= t <= fin + 10]
                real = float(fila.get('altura_real_m') or 0)
                esperado = 0 if abs(real) < 1 else 1
                ok = len(dentro) == esperado and (esperado == 0 or abs(abs(dentro[0]) - abs(real)) < 1.5)
                print(f"{fila['prueba']} rep {fila['repeticion']}: {len(dentro)} evento(s) "
                      f"{[round(x, 1) for x in dentro]} (real {real} m) → {'OK' if ok else 'FALLA'}")


if __name__ == '__main__':
    main()
