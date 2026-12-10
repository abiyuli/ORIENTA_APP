"""
mapa_puntos.py — relaciona lo que lee el OCR con los puntos de aura_mapas.json.

El OCR entrega un texto ya corregido con el léxico (p. ej. "Embarque Sur 3 Hacia Lima").
Este módulo busca a qué PUNTO del mapa corresponde y devuelve su nombre EXACTO tal
como está en el JSON (p. ej. "Embarque Sur 3 (5, 8, 9), puerta 1"), que es lo que espera la app.

Reglas de emparejamiento (en este orden):
  1) Embarques: dirección + número ("EMBARQUE SUR 3" == "Embarque Sur 3 (5, 8, 9)").
     Lo que va entre paréntesis son las RUTAS. Si se leyeron rutas en los círculos y NO
     tienen nada en común con las del embarque ("Norte 2" con un círculo "A" cuando el
     Norte 2 es la B), la lectura se descarta: algo se leyó mal (idea de aura_localizacion.py).
  2) ALIAS: textos que dice el letrero real y que no son el nombre del mapa
     ("EMBARQUE SUR EXPRESO (9 8 5)"). Van en el JSON del mapa (campo "aliases" del punto)
     o en aura_alias_ocr.json. Si el alias trae rutas entre paréntesis y se leyeron
     rutas, tienen que ser las mismas.
  3) Embarque reconocido solo por sus rutas (todas iguales y al menos 2), si es único.
  4) Otros puntos ("Puerta", "Entrada 1"...): similitud de texto >= umbral; si el nombre
     tiene números, esos números deben aparecer tal cual en la lectura.
  En 2) y 4), si los dos mejores candidatos (de lugares distintos) quedan a menos de
  MARGEN_AMBIGUEDAD puntos, no se elige ninguno.

  Los puntos de tipo "origen" y "entrada" se ignoran (son el inicio de la guía, no letreros),
  y tampoco los del pasillo que se graban para la guía ("interno": true, "Pasillo 3", "Inicio")
  ni las curvas del mapa ("Curva, lado sur", "Curva del extremo...").
  Varias PUERTAS del mismo embarque son el mismo embarque: mismo_embarque() lo dice.
"""

import json
import os
import re
import warnings
from dataclasses import dataclass, field

import ocr_senaletica as ocs

PATRON_EMBARQUE = re.compile(r"\bEMBARQUES? (NORTE|SUR) (\d{1,2})\b")
TIPOS_EXCLUIDOS = ("origen", "entrada")   # puntos de partida de la guía, no letreros (10/12/2026: entrada sur de la UNI)
# Puntos de la grabación y de la geometría del mapa, no letreros (las curvas de la Central, 10/12/2026).
NOMBRES_INTERNOS = re.compile(r"^(PASILLO( \d+)?|INICIO|CONTROL|CURVA\b.*)$")
UMBRAL_ALIAS = 85.0          # similitud mínima con un alias
MARGEN_AMBIGUEDAD = 5.0      # puntos de similitud: menos que esto entre los dos mejores = ambiguo


PALABRAS_VACIAS = {"DE", "DEL", "LA", "EL", "LOS", "LAS", "Y", "LINEA", "LINEAS"}
GENERICAS = {"EMBARQUE", "EMBARQUES", "NORTE", "SUR"}   # dicen poco por sí solas


@dataclass
class Alias:
    texto: str               # tal cual (para mostrar)
    nucleo_norm: str         # solo las PALABRAS (>= 2 letras), normalizadas
    rutas: frozenset         # letras/números sueltos del alias = rutas (se leen en los círculos)
    generico: bool           # sus palabras son solo "Embarque/Norte/Sur": exige leer las rutas


@dataclass
class Punto:
    id: str
    nombre: str            # nombre EXACTO del JSON (lo que se envía a la app)
    tipo: str
    centro_id: str
    centro: str
    zona: str
    nucleo: str            # nombre sin lo que va entre paréntesis
    nucleo_norm: str
    embarque: tuple = None # ("SUR", 3) si es un embarque
    numeros: set = field(default_factory=set)
    rutas: frozenset = frozenset()   # rutas entre paréntesis: {"5", "8", "9"} o {"A"}
    aliases: list = field(default_factory=list)


def _nucleo(nombre):
    """Nombre sin paréntesis ni ', puerta N' (el número de puerta no está en el letrero)."""
    sin_par = re.sub(r"\([^)]*\)?", " ", nombre)
    return re.sub(r",?\s*puerta\s*\d+\s*$", "", sin_par, flags=re.I).strip()


def _rutas_del_nombre(nombre):
    """'(5 8 9)' -> {5,8,9};  '(línea 5 y 8)' -> {5,8};  '(Línea A)' -> {A}."""
    rutas = set()
    for grupo in re.findall(r"\(([^)]*)\)?", nombre):
        for t in ocs.normalizar(grupo).split():
            if re.fullmatch(r"[1-9]\d?|[A-J]", t):
                rutas.add(t)
    return frozenset(rutas)


def _alias(texto):
    """Como 'firma' en aura_localizacion.py: palabras por un lado, letras/números sueltos por otro."""
    toks = [t for t in ocs.normalizar(texto).split() if t not in PALABRAS_VACIAS]
    palabras = [t for t in toks if len(t) >= 2 and not any(c.isdigit() for c in t)]
    rutas = frozenset(t for t in toks if re.fullmatch(r"[1-9]\d?|[A-J]", t))
    return Alias(texto, " ".join(palabras), rutas, set(palabras) <= GENERICAS)


def cargar_puntos(ruta):
    """Lee aura_mapas.json y devuelve la lista de puntos que pueden aparecer en un letrero."""
    with open(ruta, encoding="utf-8") as f:
        datos = json.load(f)
    puntos = []
    for c in datos.get("centros", []):
        for z in c.get("zonas", []):
            for p in z.get("puntos", []):
                nombre = (p.get("nombre") or "").strip()
                tipo = (p.get("tipo") or "").strip()
                if not nombre or tipo in TIPOS_EXCLUIDOS or p.get("interno"):
                    continue
                if tipo != "destino" and NOMBRES_INTERNOS.match(ocs.normalizar(nombre)):
                    continue
                nuc = _nucleo(nombre)
                nuc_norm = ocs.normalizar(nuc)
                m = PATRON_EMBARQUE.search(ocs.normalizar(nombre))
                puntos.append(Punto(
                    id=p.get("id", ""), nombre=nombre, tipo=tipo,
                    centro_id=c.get("id", ""), centro=c.get("nombre", ""), zona=z.get("nombre", ""),
                    nucleo=nuc, nucleo_norm=nuc_norm,
                    embarque=(m.group(1), int(m.group(2))) if m else None,
                    numeros=set(re.findall(r"\d+", nuc_norm)),
                    rutas=_rutas_del_nombre(nombre),
                    aliases=[_alias(a) for a in p.get("aliases", []) if str(a).strip()],
                ))
    return puntos


def cargar_alias(puntos, ruta):
    """
    Agrega alias desde un archivo aparte (formato de aura_localizacion.py):
        [{"punto": "<id | nombre exacto | 'Embarque Sur 3'>", "textos": ["TEXTO DEL CARTEL", ...]}]
    "Embarque Sur 3" (sin puerta) se aplica a TODAS las puertas de ese embarque.
    Devuelve la cantidad de alias agregados. Si el archivo no existe, no hace nada.
    """
    if not ruta or not os.path.isfile(ruta):
        return 0
    with open(ruta, encoding="utf-8") as f:
        items = json.load(f)
    n = 0
    for item in items:
        clave = str(item.get("punto", "")).strip()
        cn = ocs.normalizar(clave)
        m = PATRON_EMBARQUE.search(cn)
        clave_emb = (m.group(1), int(m.group(2))) if m else None
        objetivo = [p for p in puntos if p.id == clave or ocs.normalizar(p.nombre) == cn
                    or (clave_emb is not None and p.embarque == clave_emb)]
        if not objetivo:
            warnings.warn(f"Alias sin punto en el mapa: {clave!r}")
        for p in objetivo:
            for t in item.get("textos", []):
                if str(t).strip():
                    p.aliases.append(_alias(t))
                    n += 1
    return n


def mismo_embarque(a, b):
    """True si a y b son el mismo embarque de la misma estación (aunque sean puertas distintas)."""
    return (a is not None and b is not None and a.embarque is not None
            and a.embarque == b.embarque and a.centro_id == b.centro_id)


def _mismo_lugar(a, b):
    return a is b or mismo_embarque(a, b)


def avisos_duplicados(puntos):
    """Embarques repetidos en distintos centros (ambiguos si la app no indica el centro)."""
    vistos, avisos = {}, []
    for p in puntos:
        if p.embarque:
            otro = vistos.setdefault(p.embarque, p)
            if otro is not p and otro.centro_id != p.centro_id:
                avisos.append(f"'{p.nombre}' ({p.centro}) y '{otro.nombre}' ({otro.centro})")
    return avisos


def _del_centro(p, centro):
    if not centro:
        return True
    c = centro.strip().lower()
    return p.centro_id.lower() == c or ocs.normalizar(p.centro) == ocs.normalizar(centro)


def _elegir(puntuados):
    """[(puntaje, Punto)] -> (Punto, puntaje) o None si el mejor empata con OTRO lugar."""
    if not puntuados:
        return None
    puntuados.sort(key=lambda r: (r[0], len(r[1].nucleo_norm)), reverse=True)
    s, p = puntuados[0]
    for s2, p2 in puntuados[1:]:
        if _mismo_lugar(p, p2):
            continue                     # otra puerta del mismo embarque: no es ambigüedad
        if s - s2 < MARGEN_AMBIGUEDAD and len(p2.nucleo_norm) == len(p.nucleo_norm):
            return None                  # dos lugares distintos igual de parecidos
        break
    return p, s


def buscar_punto(texto, puntos, centro=None, umbral=80.0, rutas=None):
    """
    Devuelve (Punto, puntaje) del punto que corresponde a la lectura, o None.
    'centro' (id o nombre) limita la búsqueda a esa estación (lo puede mandar la app).
    'rutas' (rutas leídas en los círculos, p. ej. ["5","8","9"]) desempata y verifica embarques.
    """
    tn = ocs.normalizar(texto or "")
    rutas = frozenset(rutas or ())
    candidatos = [p for p in puntos if _del_centro(p, centro)]

    # 1) embarques: dirección + número exactos; las rutas leídas no pueden contradecirlo
    m = PATRON_EMBARQUE.search(tn) if tn else None
    if m:
        clave = (m.group(1), int(m.group(2)))
        iguales = [p for p in candidatos if p.embarque == clave]
        if iguales:
            if rutas:
                iguales = [p for p in iguales if not p.rutas or p.rutas & rutas]
                if not iguales:
                    return None          # "Norte 2" con rutas de otro embarque: lectura dudosa
            return max(iguales, key=lambda p: len(p.rutas & rutas)), 100.0

    # 2) alias (texto real del letrero)
    if tn:
        puntuados = []
        for p in candidatos:
            mejor = 0.0
            for a in p.aliases:
                if not a.nucleo_norm or (a.rutas and rutas and a.rutas != rutas):
                    continue
                if a.generico and not (a.rutas and rutas):
                    continue             # "Embarque Sur" + ruta: sin leer la ruta no dice nada
                s, _ = ocs.similitud_parcial(a.nucleo_norm, tn)
                mejor = max(mejor, s)
            if mejor >= UMBRAL_ALIAS:
                puntuados.append((mejor, p))
        r = _elegir(puntuados)
        if r:
            return r

    # 3) embarque reconocido solo por sus rutas (todas iguales y al menos 2), si es único
    if len(rutas) >= 2:
        por_rutas = [p for p in candidatos if p.embarque and p.rutas == rutas]
        lugares = []
        for p in por_rutas:
            if not any(_mismo_lugar(p, q) for q in lugares):
                lugares.append(p)
        if len(lugares) == 1:
            return por_rutas[0], 90.0

    if not tn:
        return None

    # 4) el resto de puntos: similitud de texto
    tokens = set(tn.split())
    puntuados = []
    for p in candidatos:
        if p.embarque is not None or len(p.nucleo_norm) < 3:
            continue
        if p.numeros and not p.numeros <= tokens:
            continue
        s, _ = ocs.similitud_parcial(p.nucleo_norm, tn)
        if s >= umbral:
            puntuados.append((s, p))
    return _elegir(puntuados)


def ampliar_lexico(lexico, puntos):
    """
    Devuelve el léxico con los nombres del mapa (y sus ALIAS) agregados, para que el OCR
    pueda leerlos y validarlos.
      - Los embarques ya están cubiertos por 'Embarque Sur #' / 'Embarque Norte #'.
      - Un nombre con número ("Entrada 1") se agrega como 'Entrada #' (conserva el número);
        si 'Entrada' ya existía sin '#', se le activa la opción de número.
      - Un alias ("EMBARQUE SUR EXPRESO (9 8 5)") se agrega sin lo de los paréntesis.
    Devuelve (lexico_nuevo, lista_de_cambios).
    """
    lex = list(lexico)
    indice = {n: i for i, (_, n, _) in enumerate(lex)}
    cambios = []

    def agregar(texto, con_numero):
        base = re.sub(r"\s+", " ", re.sub(r"\d+", " ", texto)).strip()
        norm = ocs.normalizar(base)
        if len(norm) < 3:
            return
        tipo = "numero" if con_numero else "normal"
        if norm in indice:
            o, n, t = lex[indice[norm]]
            if tipo == "numero" and t == "normal":
                lex[indice[norm]] = (o, n, "numero")
                cambios.append(f"{o} #")
            return
        indice[norm] = len(lex)
        lex.append((base, norm, tipo))
        cambios.append(base + (" #" if tipo == "numero" else ""))

    for p in puntos:
        if p.embarque is None:
            agregar(p.nucleo, bool(p.numeros))
        for a in p.aliases:
            if not a.generico:
                agregar(a.nucleo_norm.title(), False)
    return lex, cambios
