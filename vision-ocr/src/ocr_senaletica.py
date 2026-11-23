"""
ocr_senaletica.py  (v2, calibrado con fotos reales del Metropolitano)
Núcleo reutilizable para leer señalética:
  1) recorte con margen
  2) preprocesamiento: escala (sube o baja) + enderezado automático + denoise + CLAHE + enfoque
  3) OCR con EasyOCR sobre varias variantes de la imagen
  4) filtro de texto ajeno: descarta fragmentos fuera de la caja de YOLO (publicidad, fondo)
  5) corrección contra un léxico (con lista de palabras a ignorar, p. ej. subtítulos en inglés)
  6) votación entre variantes / frames

Cambios respecto a v1 (motivados por las fotos reales):
  - ANCHO_MAX: todo recorte se lleva a ~640 px de ancho (el de 3800 px tardaba 16 s por variante)
  - estimar_inclinacion + enderezar: letreros inclinados se leían en desorden
  - roi: el margen metía texto de publicidad vecina en la lectura
  - léxico con '!palabra' = ignorar ("South boarding", "Station")
  - los números que siguen a una entrada del léxico se conservan ("Embarque Sur 2")
  - Resultado.confiable exige al menos 2 votos
No depende de YOLO: recibe cajas (x1, y1, x2, y2) ya detectadas.
"""
import math
import re
import unicodedata
import difflib
from collections import defaultdict
from dataclasses import dataclass, field

import cv2
import numpy as np

# ---------------------------------------------------------------------------
# Parámetros (valores por defecto; ver calibrar_umbral.py)
# ---------------------------------------------------------------------------
MARGEN_RECORTE = 0.08       # margen extra alrededor de la caja de YOLO
ANCHO_OBJETIVO = 640        # recortes más angostos se amplían hasta este ancho
ESCALA_MAX = 4.0            # ampliación máxima
ANCHO_MAX = 640             # recortes más anchos se reducen (calibrado: 640 = misma exactitud
                            # que 1280 en fotos reales y la mitad de tiempo)
ANGULO_MIN = 4.0            # grados: por debajo no se endereza
ANGULO_RANGO = 60           # grados: búsqueda de inclinación en [-60, 60]
CLAHE_CLIP = 2.0
CLAHE_TILE = (4, 4)
UMBRAL_STOP = 80.0          # similitud para considerar una palabra como "a ignorar"
TOLERANCIA_ROI = 0.03       # la roi se agranda 3 % antes de filtrar fragmentos

ALLOWLIST = ("ABCDEFGHIJKLMNÑOPQRSTUVWXYZÁÉÍÓÚÜ"
             "abcdefghijklmnñopqrstuvwxyzáéíóúü"
             "0123456789 -.:/")

PARAMS_OCR = dict(
    decoder="beamsearch",
    beamWidth=5,
    allowlist=ALLOWLIST,
    text_threshold=0.6,
    low_text=0.35,
    width_ths=0.7,
    mag_ratio=1.0,
    paragraph=False,
    detail=1,
)

VARIANTES_POR_DEFECTO = ("gris", "invertida")


# ---------------------------------------------------------------------------
# Estructuras
# ---------------------------------------------------------------------------
@dataclass
class Fragmento:
    texto: str
    conf: float
    bbox: list


@dataclass
class Lectura:
    variante: str
    fragmentos: list = field(default_factory=list)
    angulo: float = 0.0

    def texto(self, conf_min=0.0):
        return " ".join(f.texto for f in self.fragmentos if f.conf >= conf_min).strip()

    def conf_media(self, conf_min=0.0):
        fr = [f for f in self.fragmentos if f.conf >= conf_min]
        n = sum(len(f.texto) for f in fr)
        return sum(f.conf * len(f.texto) for f in fr) / n if n else 0.0


@dataclass
class Resultado:
    texto: str
    validado: bool
    votos: int
    total: int
    puntaje: float
    alternativas: dict = field(default_factory=dict)

    @property
    def confiable(self):
        # mayoría Y al menos 2 lecturas coincidentes (1/1 no basta)
        return self.validado and self.votos >= max(2, math.ceil(self.total / 2))


# ---------------------------------------------------------------------------
# Geometría y calidad de imagen
# ---------------------------------------------------------------------------
def recortar_con_margen(frame, caja, margen=MARGEN_RECORTE, devolver_roi=False):
    """Recorta la caja + margen. Con devolver_roi=True devuelve también la caja de YOLO
    en coordenadas del recorte (x0, y0, x1, y1), para filtrar texto ajeno."""
    h, w = frame.shape[:2]
    x1, y1, x2, y2 = map(int, caja[:4])
    dx, dy = int((x2 - x1) * margen), int((y2 - y1) * margen)
    X1, Y1, X2, Y2 = max(0, x1 - dx), max(0, y1 - dy), min(w, x2 + dx), min(h, y2 + dy)
    rec = frame[Y1:Y2, X1:X2]
    if devolver_roi:
        return rec, (x1 - X1, y1 - Y1, x2 - X1, y2 - Y1)
    return rec


def nitidez(img):
    gris = img if img.ndim == 2 else cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    return float(cv2.Laplacian(gris, cv2.CV_64F).var())


def iou(a, b):
    xa, ya = max(a[0], b[0]), max(a[1], b[1])
    xb, yb = min(a[2], b[2]), min(a[3], b[3])
    inter = max(0, xb - xa) * max(0, yb - ya)
    union = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
    return inter / union if union > 0 else 0.0


def estimar_inclinacion(gris, rango=ANGULO_RANGO):
    """
    Perfil de proyección: se giran los bordes (Canny) y se busca el ángulo en que las
    filas quedan más "concentradas" (líneas de texto y bordes del letrero horizontales).
    Devuelve el ángulo (grados, convención cv2) que hay que aplicar para enderezar.
    """
    s = min(1.0, 500 / max(gris.shape[1], 1))
    peq = cv2.resize(gris, None, fx=s, fy=s, interpolation=cv2.INTER_AREA)
    ys, xs = np.nonzero(cv2.Canny(peq, 60, 160))
    if len(ys) < 50:
        return 0.0
    xs = xs - xs.mean()
    ys = ys - ys.mean()

    def puntaje(a):
        t = np.deg2rad(a)
        yr = ys * np.cos(t) - xs * np.sin(t)
        c = np.bincount(np.round(yr - yr.min()).astype(int)).astype(np.float64)
        return float((c ** 2).sum())

    gruesa = np.arange(-rango, rango + 1, 1.0)
    a0 = gruesa[np.argmax([puntaje(a) for a in gruesa])]
    fina = np.arange(a0 - 1, a0 + 1.01, 0.25)
    return float(fina[np.argmax([puntaje(a) for a in fina])])


def _matriz_rotacion(h, w, angulo):
    """Matriz de rotación con lienzo ampliado (no corta las esquinas)."""
    M = cv2.getRotationMatrix2D((w / 2, h / 2), angulo, 1.0)
    c, s = abs(M[0, 0]), abs(M[0, 1])
    nw, nh = int(h * s + w * c), int(h * c + w * s)
    M[0, 2] += nw / 2 - w / 2
    M[1, 2] += nh / 2 - h / 2
    return M, (nw, nh)


# ---------------------------------------------------------------------------
# Preprocesamiento
# ---------------------------------------------------------------------------
def preprocesar(recorte_bgr, variantes=VARIANTES_POR_DEFECTO, angulo=None, info=None):
    """
    Devuelve {nombre_variante: imagen_gris}.
      gris      : escala + enderezado + filtro bilateral
      clahe     : gris + CLAHE 4x4 + unsharp mask
      invertida : clahe invertida (texto blanco sobre azul -> negro sobre claro)
    'info' (dict opcional) recibe la escala, el ángulo y la matriz usada, para poder
    volver de coordenadas de la variante a coordenadas del recorte.
    """
    gris = cv2.cvtColor(recorte_bgr, cv2.COLOR_BGR2GRAY)

    # 1) Escala: amplía recortes pequeños y reduce los enormes
    h, w = gris.shape
    if w > ANCHO_MAX:
        escala = ANCHO_MAX / w
        gris = cv2.resize(gris, None, fx=escala, fy=escala, interpolation=cv2.INTER_AREA)
    else:
        escala = float(np.clip(ANCHO_OBJETIVO / max(w, 1), 1.0, ESCALA_MAX))
        if escala > 1.0:
            gris = cv2.resize(gris, None, fx=escala, fy=escala, interpolation=cv2.INTER_CUBIC)

    # 2) Enderezado
    if angulo is None:
        angulo = estimar_inclinacion(gris)
    M = None
    if abs(angulo) >= ANGULO_MIN:
        M, tam = _matriz_rotacion(*gris.shape, angulo)
        gris = cv2.warpAffine(gris, M, tam, flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
    if info is not None:
        info.update(escala=escala, angulo=angulo if M is not None else 0.0, M=M)

    # 3) Ruido
    gris = cv2.bilateralFilter(gris, d=7, sigmaColor=50, sigmaSpace=50)

    salida = {}
    if "gris" in variantes:
        salida["gris"] = gris
    if "clahe" in variantes or "invertida" in variantes:
        clahe = cv2.createCLAHE(clipLimit=CLAHE_CLIP, tileGridSize=CLAHE_TILE).apply(gris)
        suave = cv2.GaussianBlur(clahe, (0, 0), sigmaX=1.5)
        enfocada = cv2.addWeighted(clahe, 1.5, suave, -0.5, 0)
        if "clahe" in variantes:
            salida["clahe"] = enfocada
        if "invertida" in variantes:
            salida["invertida"] = cv2.bitwise_not(enfocada)
    return salida


def a_coords_recorte(punto, info):
    """Punto de la variante preprocesada -> coordenadas del recorte original."""
    x, y = punto
    if info.get("M") is not None:
        Mi = cv2.invertAffineTransform(info["M"])
        x, y = Mi @ np.array([x, y, 1.0])
    return x / info["escala"], y / info["escala"]


# ---------------------------------------------------------------------------
# OCR
# ---------------------------------------------------------------------------
def _orden_lectura(resultados):
    if not resultados:
        return resultados
    alturas = [abs(r[0][2][1] - r[0][0][1]) for r in resultados]
    tol = max(np.median(alturas) * 0.6, 1)
    return sorted(resultados, key=lambda r: (round(((r[0][0][1] + r[0][2][1]) / 2) / tol), r[0][0][0]))


def ocr_imagen(reader, imagen, params=None):
    params = {**PARAMS_OCR, **(params or {})}
    res = reader.readtext(imagen, **params)
    return [Fragmento(t.strip(), float(p), [list(map(float, pt)) for pt in b])
            for b, t, p in _orden_lectura(res) if t.strip()]


def leer_recorte(reader, recorte_bgr, variantes=VARIANTES_POR_DEFECTO, params=None, roi=None):
    """
    OCR sobre cada variante. Si se da 'roi' (caja de YOLO en coords del recorte),
    descarta los fragmentos cuyo centro cae fuera de ella (texto del fondo).
    Devuelve (lecturas, imagenes).
    """
    info = {}
    imagenes = preprocesar(recorte_bgr, variantes, info=info)
    lecturas = []
    for nombre, img in imagenes.items():
        frs = ocr_imagen(reader, img, params)
        if roi is not None:
            x0, y0, x1, y1 = roi
            tx, ty = (x1 - x0) * TOLERANCIA_ROI, (y1 - y0) * TOLERANCIA_ROI
            dentro = []
            for f in frs:
                cx, cy = np.mean(np.array(f.bbox), axis=0)
                px, py = a_coords_recorte((cx, cy), info)
                if x0 - tx <= px <= x1 + tx and y0 - ty <= py <= y1 + ty:
                    dentro.append(f)
            frs = dentro
        lecturas.append(Lectura(nombre, frs, info["angulo"]))
    return lecturas, imagenes


# ---------------------------------------------------------------------------
# Léxico
# ---------------------------------------------------------------------------
def normalizar(texto):
    """MAYÚSCULAS, sin tildes, solo alfanumérico; separa letras pegadas a números."""
    t = unicodedata.normalize("NFKD", texto.upper())
    t = "".join(c for c in t if not unicodedata.combining(c))
    t = re.sub(r"[^A-Z0-9]+", " ", t)
    t = re.sub(r"(?<=[A-Z])(?=\d)|(?<=\d)(?=[A-Z])", " ", t)   # "EMBARQUE7" -> "EMBARQUE 7"
    return re.sub(r"\s+", " ", t).strip()


def cargar_lexico(ruta):
    """
    Una entrada por línea. '#' al inicio = comentario. '!palabra' = palabra a ignorar
    (p. ej. subtítulos en inglés). 'Entrada #' = la entrada admite un número detrás
    ("Embarque Sur #" -> "Embarque Sur 2"). Devuelve lista de (original, normalizada, tipo)
    con tipo en {"normal", "numero", "ignorar"}.
    """
    lexico = []
    with open(ruta, encoding="utf-8") as f:
        for linea in f:
            linea = linea.strip()
            if not linea or linea.startswith("#"):
                continue
            tipo = "normal"
            if linea.startswith("!"):
                tipo, linea = "ignorar", linea[1:].strip()
            elif linea.endswith("#"):
                tipo, linea = "numero", linea[:-1].strip()
            lexico.append((linea, normalizar(linea), tipo))
    return lexico


def _ratio(a, b):
    return 100.0 * difflib.SequenceMatcher(None, a, b).ratio()


def _similitud(entrada_norm, ventana):
    a, b = entrada_norm.replace(" ", ""), ventana.replace(" ", "")
    if min(len(a), len(b)) / max(len(a), len(b), 1) < 0.75:   # longitudes muy distintas
        return 0.0
    return max(_ratio(entrada_norm, ventana), _ratio(a, b))


def similitud_parcial(entrada_norm, texto_norm):
    """Mejor similitud de una entrada contra las ventanas del texto -> (puntaje, (i, j))."""
    palabras = texto_norm.split()
    n = len(entrada_norm.split())
    mejor = (0.0, (0, 0))
    for k in range(max(1, n - 1) if n >= 3 else n, n + 2):
        for i in range(0, len(palabras) - k + 1):
            s = _similitud(entrada_norm, " ".join(palabras[i:i + k]))
            if s > mejor[0]:
                mejor = (s, (i, i + k))
    return mejor


def corregir_con_lexico(texto, lexico, umbral=75.0):
    """
    1) marca como ignoradas las palabras parecidas a una entrada '!' (inglés, etc.)
    2) busca TODAS las apariciones de entradas del léxico (ventanas de palabras)
    3) resuelve solapamientos por puntaje y longitud (voraz)
    4) conserva el número que sigue a una entrada 'Entrada #' (y "2 y 3")
    Devuelve (texto_corregido | None, puntaje_medio, aceptados)
    """
    tokens = normalizar(texto).split()
    if not tokens or not lexico:
        return None, 0.0, []
    entradas = [(o, n) for o, n, t in lexico if t != "ignorar"]
    ignorar = [n for o, n, t in lexico if t == "ignorar"]
    con_numero = {o for o, n, t in lexico if t == "numero"}

    # Una palabra se ignora si se parece más a una palabra '!' que a cualquier palabra del
    # léxico: "NORTH" se ignora, pero "NORTE" no (aunque NORTE~NORTH = 80).
    palabras_lex = {p for _, n in entradas for p in n.split()}

    def ignorable(t):
        if len(t) < 3 or not ignorar:
            return False
        s_stop = max(_ratio(t, s) for s in ignorar)
        s_lex = max((_ratio(t, p) for p in palabras_lex), default=0.0)
        return s_stop >= UMBRAL_STOP and s_stop > s_lex

    bloqueado = [ignorable(t) for t in tokens]
    es_num = [t.isdigit() for t in tokens]

    candidatos = []
    for original, norm in entradas:
        n = len(norm.split())
        admite_num = any(c.isdigit() for c in norm)
        for k in range(max(1, n - 1) if n >= 3 else n, n + 2):
            for i in range(0, len(tokens) - k + 1):
                if any(bloqueado[i:i + k]) or (not admite_num and any(es_num[i:i + k])):
                    continue
                s = _similitud(norm, " ".join(tokens[i:i + k]))
                if s >= umbral:
                    candidatos.append((s, len(norm), -k, i, original))
    candidatos.sort(reverse=True)

    dueño = [None] * len(tokens)
    aceptados = []
    for s, _, mk, i, original in candidatos:
        j = i - mk
        if any(d is not None for d in dueño[i:j]):
            continue
        for p in range(i, j):
            dueño[p] = len(aceptados)
        aceptados.append((i, original, s))
    if not aceptados:
        return None, 0.0, []

    # Reconstrucción en orden de lectura
    # estado[p]: "lex" (parte de una entrada), "num_ok" (entrada que admite número o "y"
    # tras un número), "num" (número conservado)
    piezas, estado = [], [None] * len(tokens)
    for p, tok in enumerate(tokens):
        d = dueño[p]
        prev = estado[p - 1] if p > 0 else None
        if d is not None:
            fin_de_entrada = p + 1 == len(tokens) or dueño[p + 1] != d
            estado[p] = "num_ok" if fin_de_entrada and aceptados[d][1] in con_numero else "lex"
            if aceptados[d][0] == p:
                piezas.append(aceptados[d][1])
        elif tok.isdigit() and len(tok) <= 2 and prev == "num_ok":
            estado[p] = "num"
            piezas.append(tok)
        elif tok == "Y" and 0 < p < len(tokens) - 1:
            sig = tokens[p + 1]
            if prev == "num" and sig.isdigit():
                estado[p] = "num_ok"                       # "Sur 2 y 3"
                piezas.append("y")
            elif prev == "lex" and dueño[p + 1] is not None:
                estado[p] = "lex"                          # "Lima y Barranco"
                piezas.append("y")
    # quita repeticiones consecutivas ("Estación UNI UNI")
    limpio = [x for q, x in enumerate(piezas) if q == 0 or normalizar(x) != normalizar(piezas[q - 1])]
    return " ".join(limpio), float(np.mean([a[2] for a in aceptados])), sorted(aceptados)


# ---------------------------------------------------------------------------
# Votación
# ---------------------------------------------------------------------------
def votar(lecturas, lexico, umbral_lex=75.0, conf_min=0.30):
    """
    peso = conf_media * (similitud/100) si coincide con el léxico; conf_media * 0.5 si no.
    Gana el texto validado con mayor peso acumulado.
    """
    puntaje, conteo, validado = defaultdict(float), defaultdict(int), {}
    total = 0
    for L in lecturas:
        crudo = L.texto(conf_min)
        if not crudo:
            continue
        total += 1
        corr, s_lex, _ = corregir_con_lexico(crudo, lexico, umbral_lex)
        clave = corr if corr else normalizar(crudo)
        puntaje[clave] += L.conf_media(conf_min) * (s_lex / 100.0 if corr else 0.5)
        conteo[clave] += 1
        validado[clave] = validado.get(clave, False) or corr is not None

    if not puntaje:
        return Resultado("", False, 0, 0, 0.0)
    ganador = max(puntaje, key=lambda k: (validado[k], puntaje[k]))
    return Resultado(ganador, validado[ganador], conteo[ganador], total, puntaje[ganador],
                     dict(sorted(puntaje.items(), key=lambda kv: -kv[1])))


# ---------------------------------------------------------------------------
# Métricas
# ---------------------------------------------------------------------------
def distancia_edicion(a, b):
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]


def cer(prediccion, referencia):
    p, r = normalizar(prediccion), normalizar(referencia)
    if not r:
        return 0.0 if not p else 1.0
    return distancia_edicion(p, r) / len(r)


def intervalo_wilson(exitos, n, z=1.96):
    if n == 0:
        return (0.0, 0.0)
    p = exitos / n
    den = 1 + z ** 2 / n
    centro = (p + z ** 2 / (2 * n)) / den
    margen = z * math.sqrt(p * (1 - p) / n + z ** 2 / (4 * n ** 2)) / den
    return (max(0.0, centro - margen), min(1.0, centro + margen))


def texto_para_opencv(texto):
    t = unicodedata.normalize("NFKD", texto)
    return "".join(c for c in t if not unicodedata.combining(c))
