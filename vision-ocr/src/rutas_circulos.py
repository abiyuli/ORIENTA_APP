"""
"""

import re

import cv2
import numpy as np

PERMITIDOS = "0123456789ABCDEFGHIJ"   # rutas: números y letras (A, B, C, D...)
PATRON_RUTA = re.compile(r"^(?:[1-9]\d?|[A-J])$")
CONF_MIN_RUTA = 0.45
ANILLO_MIN = 0.82                     # fracción del contorno que debe tener borde
HOUGH_P2 = 18                         # sensibilidad de Hough (más bajo = encuentra más círculos)
K_INTERIOR = 0.60                     # parte del radio que se recorta (sin el anillo)
LADO = 96                             # tamaño al que se agranda el interior
ERROR_ELIPSE = 0.08                   # desvío medio máximo del contorno respecto a la elipse
MAX_CANDIDATOS = 12                   # máximo de candidatos que se leen (los más grandes)


def detectar_circulos(gris):
    """[(x, y, r), ...] candidatos (todavía sin validar)."""
    h, w = gris.shape[:2]
    suave = cv2.medianBlur(gris, 5)
    r_min = max(7, int(0.035 * h))
    r_max = max(r_min + 4, int(0.22 * h))
    c = cv2.HoughCircles(suave, cv2.HOUGH_GRADIENT, dp=1.2, minDist=int(r_min * 1.8),
                         param1=120, param2=HOUGH_P2, minRadius=r_min, maxRadius=r_max)
    if c is None:
        return []
    return [(int(x), int(y), int(r)) for x, y, r in np.round(c[0]).astype(int)
            if r <= x < w - r and r <= y < h - r]


def anillo(bordes, x, y, r):
    """Fracción de puntos del contorno del círculo que caen sobre un borde (0-1)."""
    ang = np.linspace(0, 2 * np.pi, 72, endpoint=False)
    hits = 0
    for a in ang:
        for dr in (-2, -1, 0, 1, 2):
            px, py = int(x + (r + dr) * np.cos(a)), int(y + (r + dr) * np.sin(a))
            if 0 <= py < bordes.shape[0] and 0 <= px < bordes.shape[1] and bordes[py, px]:
                hits += 1
                break
    return hits / len(ang)


def _ajuste_elipse(cnt):
    """(cx, cy, a, b, ang, error) si el contorno es una elipse cerrada, si no None.
    a, b = semiejes en las direcciones 'ang' y 'ang+90' (convención de cv2.fitEllipse)."""
    if len(cnt) < 16:
        return None
    (cx, cy), (W, H), ang = cv2.fitEllipse(cnt)
    a, b = W / 2.0, H / 2.0
    if min(a, b) < 3:
        return None
    p = cnt.reshape(-1, 2).astype(np.float64) - (cx, cy)
    t = np.deg2rad(ang)
    u = p[:, 0] * np.cos(t) + p[:, 1] * np.sin(t)
    v = -p[:, 0] * np.sin(t) + p[:, 1] * np.cos(t)
    rho = np.sqrt((u / a) ** 2 + (v / b) ** 2)
    err = float(np.mean(np.abs(rho - 1.0)))
    cobertura = len(np.unique((np.degrees(np.arctan2(v / b, u / a)) // 10).astype(int))) / 36.0
    if cobertura < 0.85:
        return None
    return cx, cy, a, b, ang, err


def detectar_elipses(gris):
    """
    Círculos de ruta vistos con perspectiva = ELIPSES. Se buscan como contornos cerrados
    (anillo blanco sobre azul, o disco) en 4 binarizaciones (Otsu y adaptativa, claro y oscuro).
    Devuelve [dict(x, y, a, b, ang, r, err)] (r = radio equivalente sqrt(a*b)).
    """
    h, w = gris.shape[:2]
    bloque = max(11, int(0.15 * h) | 1)
    binas = []
    for img in (gris, cv2.bitwise_not(gris)):
        _, b1 = cv2.threshold(img, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
        b2 = cv2.adaptiveThreshold(img, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY, bloque, -5)
        binas += [b1, b2]
    cands = []
    for bina in binas:
        cnts, _ = cv2.findContours(bina, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)
        for c in cnts:
            e = _ajuste_elipse(c)
            if e is None:
                continue
            cx, cy, a, b, ang, err = e
            menor, mayor = min(a, b), max(a, b)
            if err > ERROR_ELIPSE or menor / mayor < 0.55 or menor < 0.03 * h or mayor > 0.25 * h:
                continue
            if not (mayor <= cx < w - mayor and mayor <= cy < h - mayor):
                continue
            cands.append(dict(x=int(cx), y=int(cy), a=a, b=b, ang=ang, r=float(np.sqrt(a * b)), err=err))
    return cands


def _hough_como_elipses(gris):
    """Respaldo: círculos de Hough con anillo casi completo, en el mismo formato."""
    bordes = cv2.Canny(cv2.GaussianBlur(gris, (3, 3), 0), 60, 160)
    out = []
    for x, y, r in detectar_circulos(gris):
        if anillo(bordes, x, y, r) >= ANILLO_MIN:
            out.append(dict(x=x, y=y, a=float(r), b=float(r), ang=0.0, r=float(r), err=0.05))
    return out


def _agrupar(cands):
    """Contornos concéntricos (borde exterior e interior del anillo, distintas binarizaciones)
    = el mismo círculo: se queda el más grande (el borde EXTERIOR)."""
    grupos = []
    for c in sorted(cands, key=lambda c: -c["r"]):
        for g in grupos:
            if np.hypot(c["x"] - g[0]["x"], c["y"] - g[0]["y"]) < 0.5 * (c["r"] + g[0]["r"]):
                g.append(c)
                break
        else:
            grupos.append([c])
    return [dict(g[0], n=len(g)) for g in grupos]


def preparar_interior(gris, c, lado=None):
    """Interior de la elipse (sin el anillo) llevado a un CUADRADO: corrige la perspectiva,
    agranda, y deja el carácter oscuro sobre fondo claro."""
    lado = lado or LADO
    t = np.deg2rad(c["ang"])
    R = np.array([[np.cos(t), -np.sin(t)], [np.sin(t), np.cos(t)]])
    # R·diag(a,b)·Rᵀ lleva el círculo a la elipse SIN girar el contenido (el número queda derecho)
    A = R @ np.diag([K_INTERIOR * c["a"] / (lado / 2), K_INTERIOR * c["b"] / (lado / 2)]) @ R.T
    M = np.hstack([A, (np.array([c["x"], c["y"]]) - A @ np.array([lado / 2, lado / 2])).reshape(2, 1)])
    rec = cv2.warpAffine(gris, M, (lado, lado), flags=cv2.INTER_CUBIC | cv2.WARP_INVERSE_MAP,
                         borderMode=cv2.BORDER_REPLICATE)
    _, bina = cv2.threshold(rec, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    if (bina > 0).mean() < 0.5:          # el carácter es la parte minoritaria: si es blanca, invertir
        rec = cv2.bitwise_not(rec)
    return cv2.copyMakeBorder(rec, 12, 12, 12, 12, cv2.BORDER_REPLICATE)


def leer_circulos(reader, gris, dentro_roi=None, devolver_detalle=False):
    """
    Busca y lee los círculos (o elipses, por la perspectiva) de ruta:
      1) candidatos: contornos con forma de elipse cerrada + círculos de Hough (respaldo),
      2) tamaño: radio >= 3 % del alto y >= 62 % del más grande (las "panzas" de las letras
         -o, a, e, 9- también son elipses, pero más chicas),
      3) adentro hay un carácter de ruta leído con confianza >= CONF_MIN_RUTA,
      4) si hay varios, deben estar en la misma fila.
    Devuelve [dict(ruta, x, y, r, a, b, ang, x_rel, conf), ...] de izquierda a derecha.
    """
    h, w = gris.shape[:2]
    detalle = []
    cands = []
    for c in detectar_elipses(gris) + _hough_como_elipses(gris):
        if dentro_roi is not None and not dentro_roi(c["x"], c["y"]):
            continue
        cands.append(c)
    unicos = _agrupar(cands)
    r_max = max((c["r"] for c in unicos), default=0)

    validos = []
    for c in sorted(unicos, key=lambda c: -c["r"])[:MAX_CANDIDATOS]:
        if c["r"] < 0.62 * r_max:
            detalle.append((c["x"], c["y"], int(c["r"]), "", 0.0, "más chico que los demás (letra)"))
            continue
        res = reader.recognize(preparar_interior(gris, c), allowlist=PERMITIDOS, detail=1, decoder="greedy")
        texto, conf = ("", 0.0) if not res else (res[0][1].strip().upper(), float(res[0][2]))
        if PATRON_RUTA.match(texto) and conf >= CONF_MIN_RUTA:
            validos.append(dict(c, ruta=texto, x_rel=c["x"] / w, conf=conf))
            detalle.append((c["x"], c["y"], int(c["r"]), texto, conf, "ok"))
        else:
            detalle.append((c["x"], c["y"], int(c["r"]), texto, conf, "sin ruta adentro"))

    # todos los círculos de ruta de un letrero son del mismo tamaño: una detección mucho más
    # chica que las demás suele ser un pedazo del anillo y lee mal ("12" -> "1")
    if len(validos) >= 2:
        r_med = float(np.median([v["r"] for v in validos]))
        for v in [v for v in validos if v["r"] < 0.8 * r_med]:
            detalle.append((v["x"], v["y"], int(v["r"]), v["ruta"], v["conf"], "más chico que las otras rutas"))
        validos = [v for v in validos if v["r"] >= 0.8 * r_med]

    # todos en la misma fila
    if len(validos) >= 2:
        y_med = float(np.median([c["y"] for c in validos]))
        r_med = float(np.median([c["r"] for c in validos]))
        fuera = [c for c in validos if abs(c["y"] - y_med) > 0.8 * r_med]
        for c in fuera:
            detalle.append((c["x"], c["y"], int(c["r"]), c["ruta"], c["conf"], "fuera de la fila"))
        validos = [c for c in validos if c not in fuera]
    validos.sort(key=lambda c: c["x"])
    return (validos, detalle) if devolver_detalle else validos


def borrar_circulos(gris, circulos, margen=1.25):
    """Pinta cada círculo (elipse) de ruta con el color del fondo que lo rodea, para que el
    OCR del texto no lo mezcle con las palabras."""
    out = gris.copy()
    if not circulos:
        return out
    r_med = float(np.median([c["r"] for c in circulos]))
    for c in circulos:
        k = max(1.0, r_med / max(c["r"], 1e-6)) * margen
        ejes = (int(c["a"] * k), int(c["b"] * k))
        anillo_m = np.zeros_like(gris)
        cv2.ellipse(anillo_m, (c["x"], c["y"]), (ejes[0] + 7, ejes[1] + 7), c["ang"], 0, 360, 255, -1)
        cv2.ellipse(anillo_m, (c["x"], c["y"]), (ejes[0] + 2, ejes[1] + 2), c["ang"], 0, 360, 0, -1)
        fondo = int(np.median(gris[anillo_m > 0])) if (anillo_m > 0).any() else int(np.median(gris))
        cv2.ellipse(out, (c["x"], c["y"]), ejes, c["ang"], 0, 360, fondo, -1)
    return out


def rutas_de_fragmentos(fragmentos, ancho):
    """Fragmentos del OCR del texto formados solo por números ("5 8 9") -> posibles rutas.
    OJO: ya NO se usa por defecto: con los círculos borrados, un número suelto en el texto
    suele ser el número del EMBARQUE ("Sur 9" -> "9"), no una ruta."""
    rutas = []
    for f in fragmentos:
        tokens = f.texto.replace("(", " ").replace(")", " ").split()
        if tokens and all(t.isdigit() and PATRON_RUTA.match(t) for t in tokens):
            xs = [p[0] for p in f.bbox]
            x0, x1 = min(xs), max(xs)
            for i, t in enumerate(tokens):
                rutas.append(dict(ruta=t, x_rel=(x0 + (i + 0.5) * (x1 - x0) / len(tokens)) / ancho,
                                  conf=f.conf))
    return rutas


def votar_rutas(historial, minimo=2):
    """
    historial: una lista de rutas (dicts con 'ruta' y 'x_rel') por cada lectura del letrero.
    Una ruta se acepta si aparece en al menos 'minimo' lecturas (o en todas, si hay menos).
    Devuelve las rutas ordenadas por posición: ["5", "8", "9"].
    """
    if not historial:
        return []
    minimo = min(minimo, len(historial))
    conteo, pos = {}, {}
    for lectura in historial:
        for ruta in {c["ruta"] for c in lectura}:
            conteo[ruta] = conteo.get(ruta, 0) + 1
        for c in lectura:
            pos.setdefault(c["ruta"], []).append(c["x_rel"])
    return sorted([r for r, n in conteo.items() if n >= minimo], key=lambda r: float(np.mean(pos[r])))
