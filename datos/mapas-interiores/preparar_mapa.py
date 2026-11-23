#!/usr/bin/env python3
"""
preparar_mapa.py — convierte una grabación de la app (Exportar mapa) en el mapa
que usan JUNTOS la app ORIENTA y la Raspberry (visión/OCR).

Uso (desde la carpeta del repo, en la PC):
    python datos/mapas-interiores/preparar_mapa.py  aura_mapas_2026-11-03_12-15.json
    python datos/mapas-interiores/preparar_mapa.py  export.json --escala 0.8   (si midieron el largo real)
    python datos/mapas-interiores/preparar_mapa.py  aura_mapas_2026-11-03_12-15.json --escala-final 0.55 --entrada-en-eje
        (UNI, 22/11/2026: largo medido de entrada a entrada el 18/11; la estación es un solo pasillo)
    python datos/mapas-interiores/preparar_mapa.py  aura_mapas_2026-11-03_12-15.json --escala-final 0.55 --entrada-en-eje \
        --ancho-pasillo 3 --ancho-rama 1.5
        (con anchos: guía por campo. 3 m / 1,5 m: el pasillo mide 3-4 m con los embarques según el
        equipo, 22/11/2026; sin medición con wincha todavía)

Qué hace
  1. Toma el mapa actual del repo (datos/mapas-interiores/aura_mapas_limpio.json).
  2. Busca en el export las zonas GRABADAS con la app (id "zn_gr…") de estaciones
     que ya están en el mapa (las casas y pruebas se ignoran).
  3. Las REVISA (modelo "espina": pasillo recto al medio + rama a cada puerta):
       - corrige las VUELTAS PERDIDAS: al volver de la puerta al pasillo se dan 1-2
         pasos y ConfirmadorPasos (Kotlin) descarta las rachas de menos de 3 pasos;
         el "Pasillo" queda encima de la puerta y todo lo que sigue, corrido de lado.
         Se le resta ese corrimiento lateral a todos los puntos siguientes;
       - ajusta una recta a lo largo del andén (la estación es recta) y pone el
         pasillo SOBRE esa recta: así desaparece el zigzag que deja la deriva de
         los sensores al caminar de puerta en puerta;
       - cada puerta de embarque queda a RAMA_M del pasillo, del lado que le
         toca (norte a un lado, sur al otro: el lado se deduce de lo medido);
       - junta puertas repetidas (< MISMA_PUERTA_M) y numera las demás
         ("Embarque Norte 1 (Línea A), puerta 2");
       - escribe los nombres con un mismo formato (la app y el OCR los leen).
  4. RETROALIMENTA con el mapa anterior de la misma estación:
       - copia la referencia GPS de la entrada si la grabación no la tiene;
       - comprueba que estén los mismos embarques, con las mismas líneas y en el
         mismo orden; compara el largo y el rumbo del andén (reporte).
  5. Escribe el MISMO archivo en los tres lugares:
       datos/mapas-interiores/aura_mapas_limpio.json   (fuente)
       orienta-app/src/data/aura/aura_mapas.json        (app)
       vision-ocr/src/aura_mapas.json                   (Raspberry)
     La zona revisada va PRIMERA (la usa "Guíame al andén"); la anterior queda
     detrás como respaldo. La zona revisada lleva "basadoEn": <id grabado>, así
     la app deja de usar la grabación sin revisar que tenga guardada.

  6. (Opcional) ANCHOS: con --ancho-pasillo / --ancho-rama cada conexión lleva
     su ancho caminable ("ancho", en metros). Con anchos en el mapa la app guía
     por campo (desvío = pérdida de progreso, no distancia a la línea). Sin
     estas opciones el mapa sale como siempre.
     Para mapas que no son "espina" (Estación Central), usar poner_anchos.py.

Solo usa la biblioteca estándar de Python (no hace falta numpy).
"""

import argparse
import copy
import json
import math
import re
import sys
import unicodedata
from datetime import datetime, timezone
from pathlib import Path

RAMA_M = 1.2            # pasillo (centro del andén) -> puerta. Menor que radioLlegada (1,5 m en
                        # SeguidorRuta): "llegaste" suena aunque se pierdan los últimos 1-2 pasos.
VUELTA_PERDIDA_M = 0.3  # pasillo guardado a menos de esto del embarque anterior = no se contó ningún paso de vuelta
MISMA_PUERTA_M = 2.0    # dos puertas del mismo embarque más cerca que esto = la misma
JUNTAR_PASILLO_M = 1.0  # nodos del pasillo más cerca que esto se juntan

RAIZ = Path(__file__).resolve().parents[2]
FUENTE = RAIZ / "datos/mapas-interiores/aura_mapas_limpio.json"
DESTINOS = [FUENTE, RAIZ / "orienta-app/src/data/aura/aura_mapas.json", RAIZ / "vision-ocr/src/aura_mapas.json"]


# ───────────────────────────── utilidades ─────────────────────────────
def norm(t):
    t = unicodedata.normalize("NFKD", str(t or "").lower())
    t = "".join(c for c in t if not unicodedata.combining(c))
    return " ".join(re.sub(r"[^a-z0-9]+", " ", t).split())


def embarque_de(nombre):
    """'Embarque norte 1 ( A)' -> ('norte', 1, ['A'])  |  None si no es embarque."""
    base = nombre.split("(")[0]
    m = re.search(r"\b(norte|sur)\s*(\d{1,2})\b", norm(base))
    if not m:
        return None
    lineas = []
    for grupo in re.findall(r"\(([^)]*)\)?", nombre):
        for t in norm(grupo).upper().split():
            if re.fullmatch(r"[1-9]\d?|[A-J]", t) and t not in lineas:
                lineas.append(t)
    return m.group(1), int(m.group(2)), lineas


def nombre_embarque(sentido, num, lineas, puerta=None, total=1):
    if len(lineas) == 1 and lineas[0].isalpha():
        par = f"(Línea {lineas[0]})"
    elif lineas:
        par = "(" + ", ".join(lineas) + ")"
    else:
        par = ""
    n = f"Embarque {sentido.capitalize()} {num} {par}".strip()
    return f"{n}, puerta {puerta}" if total > 1 else n


def red(v, d=3):
    return round(v, d)


def ahora_iso():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def eje_principal(xy):
    """Dirección de mayor dispersión (PCA 2D, sin numpy). Devuelve (centro, eje, normal)."""
    n = len(xy)
    cx, cy = sum(p[0] for p in xy) / n, sum(p[1] for p in xy) / n
    sxx = sum((p[0] - cx) ** 2 for p in xy)
    syy = sum((p[1] - cy) ** 2 for p in xy)
    sxy = sum((p[0] - cx) * (p[1] - cy) for p in xy)
    ang = 0.5 * math.atan2(2 * sxy, sxx - syy)
    ex, ey = math.cos(ang), math.sin(ang)
    return (cx, cy), (ex, ey), (-ey, ex)


def rumbo(ex, ey):
    """Rumbo en grados (0 = +y/norte, 90 = +x/este), como AURA (atan2(dx, dy))."""
    return (math.degrees(math.atan2(ex, ey)) + 360) % 360


# ───────────────────────────── revisión de una zona ─────────────────────────────
def revisar_zona(zona, zona_previa, escala=1.0, reporte=print, entrada_en_eje=False, escala_final=1.0,
                 ancho_pasillo=None, ancho_rama=None):
    pts = zona["puntos"]
    origen = next((p for p in pts if p["tipo"] == "origen"), pts[0])
    ox, oy = origen["x"], origen["y"]
    # Todo relativo a la entrada (= el 0,0 de la referencia GPS) y con la escala pedida.
    P = [dict(p, x=(p["x"] - ox) * escala, y=(p["y"] - oy) * escala) for p in pts]
    if len(P) < 4:
        raise ValueError("La grabación tiene muy pocos puntos.")

    def ajustar_eje(lista):
        (cx_, cy_), (ex_, ey_), (nx_, ny_) = eje_principal([(p["x"], p["y"]) for p in lista if p["id"] != origen["id"]])
        if cx_ * ex_ + cy_ * ey_ < 0:          # el eje apunta "hacia adentro" de la estación
            ex_, ey_, nx_, ny_ = -ex_, -ey_, -nx_, -ny_
        return (cx_, cy_), (ex_, ey_), (nx_, ny_)

    def corregir_vueltas(nx_, ny_):
        """Resta el corrimiento lateral de cada vuelta no contada (ver VUELTA_PERDIDA_M)."""
        ox_, oy_, n, salida = 0.0, 0.0, 0, []
        espina = emb = None                       # índices en 'salida'
        for i, p in enumerate(P0):                 # siempre desde lo grabado (no lo ya corregido)
            q = dict(p, x=p["x"] - ox_, y=p["y"] - oy_)
            if (p["tipo"] == "referencia" and emb is not None and espina is not None
                    and math.hypot(p["x"] - P0[emb]["x"], p["y"] - P0[emb]["y"]) < VUELTA_PERDIDA_M):
                l = (q["x"] - salida[espina]["x"]) * nx_ + (q["y"] - salida[espina]["y"]) * ny_
                ox_, oy_ = ox_ + l * nx_, oy_ + l * ny_
                q["x"], q["y"] = q["x"] - l * nx_, q["y"] - l * ny_
                n += 1
            salida.append(q)
            if p["tipo"] in ("referencia", "origen"):
                espina, emb = i, None
            elif p["tipo"] == "destino":
                emb = i
        return salida, n

    P0 = P
    (cx, cy), (ex, ey), (nx, ny) = ajustar_eje(P0)
    for _ in range(3):                            # eje <-> corrección (converge enseguida)
        P, n_vueltas = corregir_vueltas(nx, ny)
        (cx, cy), (ex, ey), (nx, ny) = ajustar_eje(P)
    if n_vueltas:
        reporte(f"  · Vueltas al pasillo NO contadas (1-2 pasos, ConfirmadorPasos las descarta): "
                f"{n_vueltas}. Corregidas restando el corrimiento lateral.")
    cuerpo = [p for p in P if p["id"] != origen["id"]]
    s_de = lambda p: (p["x"] - cx) * ex + (p["y"] - cy) * ey
    l_de = lambda p: (p["x"] - cx) * nx + (p["y"] - cy) * ny
    # --entrada-en-eje: la estación es UN pasillo y la entrada está en su línea. Se corre el
    # eje de lado hasta que pase por la entrada (0,0), y el acceso ("Inicio") queda sobre él:
    # así no aparece un giro inventado por la brújula junto a los torniquetes.
    corrimiento = (cx * nx + cy * ny) if entrada_en_eje else 0.0
    en_eje = lambda s: (cx + s * ex - corrimiento * nx, cy + s * ey - corrimiento * ny)

    # ── embarques: lado de cada sentido según lo medido ──
    puertas = []
    for p in cuerpo:
        e = embarque_de(p["nombre"]) if p["tipo"] == "destino" or "embarque" in norm(p["nombre"]) else None
        if e:
            puertas.append(dict(p=p, sentido=e[0], num=e[1], lineas=e[2], s=s_de(p), l=l_de(p)))
    if not puertas:
        raise ValueError("La grabación no tiene embarques.")
    lat_norte = [q["l"] for q in puertas if q["sentido"] == "norte"]
    lat_sur = [q["l"] for q in puertas if q["sentido"] == "sur"]
    media = lambda v: sum(v) / len(v) if v else 0.0
    signo_norte = 1.0 if media(lat_norte) - media(lat_sur) >= 0 else -1.0
    acuerdo = sum(1 for q in puertas if (q["l"] * signo_norte > 0) == (q["sentido"] == "norte"))
    reporte(f"  · Lado de las puertas: {acuerdo}/{len(puertas)} medidas del lado esperado "
            f"(norte {media(lat_norte):+.1f} m, sur {media(lat_sur):+.1f} m del eje). "
            f"Dispersión lateral = deriva de los sensores; el mapa revisado pone las puertas a {RAMA_M} m.")

    # ── juntar puertas repetidas y numerar ──
    grupos = {}
    for q in sorted(puertas, key=lambda q: q["s"]):
        clave = (q["sentido"], q["num"])
        lista = grupos.setdefault(clave, [])
        if lista and abs(q["s"] - lista[-1]["s"]) < MISMA_PUERTA_M:
            reporte(f"  · Puerta repetida juntada: '{q['p']['nombre']}' ({q['p']['id']}) "
                    f"a {abs(q['s'] - lista[-1]['s']):.1f} m de otra")
            continue
        if lista and q["lineas"] and lista[0]["lineas"] and set(q["lineas"]) != set(lista[0]["lineas"]):
            reporte(f"  ! Líneas distintas en el mismo embarque: {lista[0]['lineas']} vs {q['lineas']}")
        lista.append(q)
    for lista in grupos.values():
        lineas = next((q["lineas"] for q in lista if q["lineas"]), [])
        for k, q in enumerate(lista, 1):
            q["nombre"] = nombre_embarque(q["sentido"], q["num"], lineas, k, len(lista))

    # ── espina: entrada -> (referencias de acceso) -> nodos del pasillo frente a cada puerta ──
    # Los puntos de pasillo grabados quedan proyectados sobre el eje; en un pasillo recto
    # solo hacen falta nodos frente a cada puerta y al inicio.
    vivas = [q for lista in grupos.values() for q in lista]
    inicio = next((p for p in cuerpo if p["tipo"] != "destino" and norm(p["nombre"]) == "inicio"), None)
    nodos = []  # (s, id, nombre, puerta|None)
    s_min = min(q["s"] for q in vivas)
    if inicio is not None and s_de(inicio) < s_min - JUNTAR_PASILLO_M:
        nodos.append([s_de(inicio), inicio["id"], inicio["nombre"], None])
    for q in sorted(vivas, key=lambda q: q["s"]):
        if nodos and abs(q["s"] - nodos[-1][0]) < JUNTAR_PASILLO_M and nodos[-1][3] is not None:
            q["nodo"] = nodos[-1][1]           # dos puertas enfrentadas comparten el nodo
            continue
        nid = f"{q['p']['id']}_p"
        # Nombre SIN la palabra "embarque": la app y el OCR toman como andén todo lo que la dice.
        nodos.append([q["s"], nid, f"Pasillo {sum(1 for x in nodos if x[3] is not None) + 1}", q])
        q["nodo"] = nid

    zona_id = f"{zona['id']}_rev"
    nuevos, conexiones = [], []
    ts = ahora_iso()

    def punto(pid, nombre, tipo, x, y, base=None, interno=False, frente_a=None):
        d = {"id": pid, "nombre": nombre, "tipo": tipo, "x": red(x), "y": red(y), "z": 0, "nivel": 0,
             "createdAt": (base or {}).get("createdAt", ts)}
        if interno:
            d["interno"] = True          # el OCR no lo busca en letreros (es solo para la guía)
        if frente_a:
            d["frenteA"] = frente_a      # puerta que queda al lado de este nodo del pasillo
        nuevos.append(d)
        return d

    def unir(a, b, ancho=None):
        cx = {"id": f"cx_{zona_id[3:]}_{len(conexiones) + 1}", "puntoAId": a["id"], "puntoBId": b["id"],
              "distancia": red(math.hypot(a["x"] - b["x"], a["y"] - b["y"])), "createdAt": ts}
        if ancho is not None:
            cx["ancho"] = red(ancho, 2)   # ancho caminable (m): la app guía por campo
        conexiones.append(cx)

    ent = punto(origen["id"], "Entrada de la estación", "origen", 0.0, 0.0, origen)
    anterior = ent
    por_id = {}
    for s, nid, nom, q in nodos:
        # El acceso ("Inicio") no es parte del andén: queda donde se grabó. El resto, sobre el eje.
        x, y = (inicio["x"], inicio["y"]) if q is None and not entrada_en_eje else en_eje(s)
        n = punto(nid, nom, "referencia", x, y, q["p"] if q else inicio, interno=True,
                  frente_a=q["p"]["id"] if q else None)
        por_id[nid] = n
        unir(anterior, n, ancho_pasillo)
        anterior = n
    for q in sorted(vivas, key=lambda q: q["s"]):
        base = por_id[q["nodo"]]
        lado = signo_norte if q["sentido"] == "norte" else -signo_norte
        d = punto(q["p"]["id"], q["nombre"], "destino", base["x"] + lado * RAMA_M * nx, base["y"] + lado * RAMA_M * ny, q["p"])
        unir(base, d, ancho_rama)

    # --escala-final: el largo real medido. Se aplica DESPUÉS de revisar, para que los umbrales
    # de la revisión (vueltas, puertas repetidas) actúen igual que sobre la grabación. Las
    # puertas se vuelven a poner a RAMA_M del pasillo (el ancho no cambia con el largo).
    if escala_final != 1.0:
        for d in nuevos:
            d["x"], d["y"] = red(d["x"] * escala_final), red(d["y"] * escala_final)
        por = {d["id"]: d for d in nuevos}
        for c in conexiones:
            a, b = por[c["puntoAId"]], por[c["puntoBId"]]
            if b["tipo"] == "destino":
                dd = math.hypot(b["x"] - a["x"], b["y"] - a["y"]) or 1.0
                b["x"], b["y"] = red(a["x"] + (b["x"] - a["x"]) * RAMA_M / dd), red(a["y"] + (b["y"] - a["y"]) * RAMA_M / dd)
            c["distancia"] = red(math.hypot(b["x"] - a["x"], b["y"] - a["y"]))
        reporte(f"  · Escala final x{escala_final}: largo real medido.")

    # ── retroalimentación con el mapa anterior ──
    origen_gps = dict(zona.get("origen") or {})
    if zona_previa is not None:
        if origen_gps.get("lat") is None and (zona_previa.get("origen") or {}).get("lat") is not None:
            origen_gps = dict(zona_previa["origen"])
            reporte(f"  · GPS de la entrada copiado del mapa anterior ({zona_previa['id']}).")
        prev = {}
        for p in zona_previa["puntos"]:
            e = embarque_de(p["nombre"])
            if e:
                prev[(e[0], e[1])] = (e[2], math.hypot(p["x"], p["y"]))
        orden_prev = [k for k, _ in sorted(prev.items(), key=lambda kv: kv[1][1])]
        orden_nuevo = [k for k, lista in sorted(grupos.items(), key=lambda kv: kv[1][0]["s"])]
        faltan = [k for k in prev if k not in grupos]
        sobran = [k for k in grupos if k not in prev]
        reporte(f"  · Embarques: {len(grupos)} grabados, {len(prev)} en el mapa anterior"
                + (f"; faltan {faltan}" if faltan else "") + (f"; nuevos {sobran}" if sobran else ""))
        for k in grupos:
            if k in prev and prev[k][0] and grupos[k][0]["lineas"] and set(prev[k][0]) != set(grupos[k][0]["lineas"]):
                reporte(f"  ! Líneas de {k}: antes {prev[k][0]}, ahora {grupos[k][0]['lineas']}")
        comunes = [k for k in orden_nuevo if k in prev]
        reporte("  · Orden a lo largo del andén: " + ("IGUAL al mapa anterior" if comunes == [k for k in orden_prev if k in grupos]
                                                       else f"DISTINTO (antes {orden_prev}, ahora {orden_nuevo})"))
        lejos_nuevo = max(math.hypot(d["x"], d["y"]) for d in nuevos if d["tipo"] == "destino")
        lejos_prev = max(v[1] for v in prev.values()) if prev else 0
        if lejos_prev:
            reporte(f"  · Largo hasta el embarque más lejano: ahora {lejos_nuevo:.0f} m, antes {lejos_prev:.0f} m "
                    f"(x{lejos_nuevo / lejos_prev:.2f}). Si no se parecen, medir el andén real y usar --escala.")
        pp = [(p["x"], p["y"]) for p in zona_previa["puntos"] if p["tipo"] != "origen"]
        if len(pp) >= 2:
            _, (px, py), _ = eje_principal(pp)
            r1, r0 = rumbo(ex, ey), rumbo(px, py)
            dif = min(abs(r1 - r0), 360 - abs(r1 - r0))
            dif = min(dif, 180 - dif)
            reporte(f"  · Rumbo del andén: ahora {r1:.0f}°, antes {r0:.0f}° (diferencia {dif:.0f}°).")

    largo_grab = sum(c["distancia"] for c in zona["conexiones"])
    largo_rev = sum(c["distancia"] for c in conexiones)
    reporte(f"  · Puntos: {len(pts)} grabados -> {len(nuevos)} ({sum(1 for d in nuevos if d['tipo'] == 'destino')} puertas). "
            f"Conexiones: {len(zona['conexiones'])} -> {len(conexiones)}; metros de grafo {largo_grab:.0f} -> {largo_rev:.0f}.")

    return {
        "id": zona_id,
        "nombre": f"{zona['nombre']} (revisado)",
        "basadoEn": zona["id"],
        "revision": {"fecha": ts, "modelo": "espina recta + rama a cada puerta"
                     + ("; entrada sobre el eje" if entrada_en_eje else ""), "rama_m": RAMA_M,
                     "escala": escala * escala_final, "herramienta": "datos/mapas-interiores/preparar_mapa.py"},
        "origen": {"lat": origen_gps.get("lat"), "lng": origen_gps.get("lng"), "accuracy_m": origen_gps.get("accuracy_m")},
        "puntos": nuevos,
        "conexiones": conexiones,
        "createdAt": zona.get("createdAt", ts),
    }


def comprobar(zona):
    """Toda la zona conectada y sin conexiones rotas."""
    ids = {p["id"] for p in zona["puntos"]}
    assert len(ids) == len(zona["puntos"]), "ids repetidos"
    vec = {i: set() for i in ids}
    for c in zona["conexiones"]:
        assert c["puntoAId"] in ids and c["puntoBId"] in ids, f"conexión rota {c['id']}"
        vec[c["puntoAId"]].add(c["puntoBId"])
        vec[c["puntoBId"]].add(c["puntoAId"])
    inicio = next(p["id"] for p in zona["puntos"] if p["tipo"] == "origen")
    vistos, pila = {inicio}, [inicio]
    while pila:
        for v in vec[pila.pop()]:
            if v not in vistos:
                vistos.add(v)
                pila.append(v)
    assert vistos == ids, f"puntos sueltos: {ids - vistos}"


# ───────────────────────────── principal ─────────────────────────────
def preparar(export, base, escala=1.0, reporte=print, entrada_en_eje=False, escala_final=1.0,
             ancho_pasillo=None, ancho_rama=None):
    salida = copy.deepcopy(base)
    ids_base = {c["id"]: c for c in salida["centros"]}
    revisadas = 0
    for c in export.get("centros", []):
        destino = ids_base.get(c["id"])
        if destino is None:
            reporte(f"(se ignora '{c.get('nombre')}': no es una estación del mapa)")
            continue
        for z in c.get("zonas", []):
            if not str(z.get("id", "")).startswith("zn_gr") or str(z["id"]).endswith("_rev"):
                continue
            previas = [zz for zz in destino.get("zonas", []) if zz.get("basadoEn") != z["id"] and not zz["id"].startswith("zn_gr")]
            zona_previa = next((zz for zz in previas if zz.get("puntos")), None)
            reporte(f"\n{c['nombre']}: grabación '{z['nombre']}' ({z['id']})")
            rev = revisar_zona(z, zona_previa, escala, reporte, entrada_en_eje, escala_final, ancho_pasillo, ancho_rama)
            if ancho_pasillo is not None or ancho_rama is not None:
                reporte(f"  · anchos: pasillo {ancho_pasillo} m, rama a la puerta {ancho_rama} m (guía por campo).")
            comprobar(rev)
            destino["zonas"] = [rev] + [zz for zz in destino.get("zonas", [])
                                        if zz.get("basadoEn") != z["id"] and zz["id"] != z["id"]]
            revisadas += 1
    salida["generado"] = ahora_iso()
    return salida, revisadas


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("export", help="aura_mapas_AAAA-MM-DD_HH-MM.json exportado desde la app")
    ap.add_argument("--base", default=str(FUENTE), help="mapa actual (por defecto el del repo)")
    ap.add_argument("--escala", type=float, default=1.0, help="multiplica las distancias (si se midió el largo real)")
    ap.add_argument("--solo-revisar", action="store_true", help="no escribe archivos, solo muestra el reporte")
    ap.add_argument("--ancho-pasillo", type=float, default=None,
                    help="ancho caminable del pasillo/andén en metros (medido con wincha); activa la guía por campo")
    ap.add_argument("--ancho-rama", type=float, default=None,
                    help="ancho de la rama pasillo -> puerta en metros (p. ej. 1.5)")
    ap.add_argument("--escala-final", type=float, default=1.0,
                    help="largo real / largo grabado, aplicado tras revisar (p. ej. 0.55 en la UNI, medido el 18/11/2026)")
    ap.add_argument("--entrada-en-eje", action="store_true",
                    help="la estación es un solo pasillo: la entrada y el acceso quedan en la línea del pasillo")
    a = ap.parse_args()

    export = json.loads(Path(a.export).read_text(encoding="utf-8"))
    base = json.loads(Path(a.base).read_text(encoding="utf-8"))
    salida, n = preparar(export, base, a.escala, entrada_en_eje=a.entrada_en_eje, escala_final=a.escala_final,
                         ancho_pasillo=a.ancho_pasillo, ancho_rama=a.ancho_rama)
    if not n:
        print("No encontré zonas grabadas (zn_gr…) de estaciones del mapa.")
        return 1
    if a.solo_revisar:
        print("\n(--solo-revisar: no se escribió nada)")
        return 0
    texto = json.dumps(salida, ensure_ascii=False, indent=2) + "\n"
    for d in DESTINOS:
        if d.parent.is_dir():
            d.write_text(texto, encoding="utf-8")
            print(f"escrito: {d.relative_to(RAIZ)}")
    copia = RAIZ / "datos/mapas-interiores" / Path(a.export).name
    if not copia.exists():
        copia.write_text(Path(a.export).read_text(encoding="utf-8"), encoding="utf-8")
        print(f"grabación original guardada: {copia.relative_to(RAIZ)}")
    print("\nSiguiente: compilar la app (compilar-y-probar.bat) y copiar vision-ocr/src/aura_mapas.json a la Raspberry.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
