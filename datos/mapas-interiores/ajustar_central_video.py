#!/usr/bin/env python3
"""
ajustar_central_video.py — corrige el ORDEN de la Estación Central (zona zn_central_rev)
con el video de Yuliana del 10/12/2026 (vuelta completa al óvalo, 8 min).

Lo que mostró el video (orden real, caminando desde el Embarque Norte 1):
  andén norte:  Norte 1 → Salida → Norte 2 → Norte 3 → Salida → Norte 4 → Salida → Norte 5
  curva (U) que lleva al andén sur
  andén sur:    Sur 6 → Salida → Sur 7 → Salida → Sur 8 → Salida → Sur 9 → Sur 10
  y en el otro extremo, otra curva que vuelve a Norte 1 (no hay cruce por el medio).

Correcciones sobre el mapa armado con preparar_central.py:
  1. Norte 5 estaba EN la curva, lejos del andén: va en el mismo pasillo norte, después de la
     Salida Norte 1 (a ~22 m, por el tiempo de caminata del video).
  2. Salida Norte 3 estaba entre Norte 2 y Norte 3: el letrero «Salida ← / Embarques Norte 2 al 5 ↑»
     la pone entre Norte 1 y Norte 2.
  3. El paso al andén sur («Pasillo que une norte y sur») estaba entre Norte 2 y Norte 1: va en el
     EXTREMO, después de Norte 1, como la otra curva del óvalo.
  4. Las dos curvas (Norte 5 - Sur 6 y Norte 1 - Sur 10) se dibujan como una U (media circunferencia).
Las distancias medidas en las grabaciones no se tocan (la escala sigue pendiente: contar losetas
de 60 cm entre dos embarques). Después de correr esto, volver a aplicar anchos_central.json.

Uso:
    python datos/mapas-interiores/ajustar_central_video.py mapa.json [-o salida.json]
Es idempotente: correrlo dos veces deja el mismo mapa. Solo biblioteca estándar.
"""

import argparse
import json
import math
import sys
from pathlib import Path

ZONA = "zn_central_rev"
RAMA = 1.2            # m: del pasillo a la puerta (como preparar_central.py)
N5_TRAS_SALIDA = 22.0 # m después de la Salida Norte 1 (video: 27 s a ~0,8 m/s)
EXTREMO = 4.0         # m después de Norte 1 donde empieza la curva del extremo
AHORA = "2026-12-10T19:00:00.000Z"


def ajustar(mapa, reporte=print):
    zona = next((z for c in mapa["centros"] for z in c["zonas"] if z["id"] == ZONA), None)
    if zona is None:
        raise SystemExit(f"No está la zona {ZONA}.")
    P = {p["id"]: p for p in zona["puntos"]}
    pid = lambda k: f"pt_central_{k}"

    # Eje del andén norte (recta por los nodos del pasillo): dirección y normal hacia los buses.
    norte = [p for p in zona["puntos"] if p.get("interno") and p["nombre"].startswith("Pasillo norte")]
    cx = sum(p["x"] for p in norte) / len(norte)
    cy = sum(p["y"] for p in norte) / len(norte)
    sxx = sum((p["x"] - cx) ** 2 for p in norte)
    syy = sum((p["y"] - cy) ** 2 for p in norte)
    sxy = sum((p["x"] - cx) * (p["y"] - cy) for p in norte)
    a = 0.5 * math.atan2(2 * sxy, sxx - syy)
    ex, ey = math.cos(a), math.sin(a)
    if ey < 0:
        ex, ey = -ex, -ey                     # e: hacia la curva de Norte 5 (y crece)
    n4, n4p = P[pid("N4")], P[pid("N4_p")]
    nx, ny = n4["x"] - n4p["x"], n4["y"] - n4p["y"]
    nl = math.hypot(nx, ny)
    nx, ny = nx / nl, ny / nl                 # n: del pasillo hacia las puertas de embarque
    s_de = lambda p: (p["x"] - cx) * ex + (p["y"] - cy) * ey
    en_eje = lambda s: (cx + s * ex, cy + s * ey)

    def mover(punto, s, lado):
        x, y = en_eje(s)
        punto["x"], punto["y"] = round(x + lado * RAMA * nx, 3), round(y + lado * RAMA * ny, 3)

    def poner_p(key, s):
        x, y = en_eje(s)
        p = P.get(pid(key) + "_p")
        if p is None:
            p = dict(id=pid(key) + "_p", nombre="Pasillo norte", tipo="referencia", z=0, nivel=0,
                     createdAt=AHORA, interno=True, frenteA=pid(key))
            zona["puntos"].append(p)
            P[p["id"]] = p
        p["x"], p["y"] = round(x, 3), round(y, 3)
        return p

    # 1. Norte 5 en el pasillo norte, después de la Salida Norte 1.
    s_n5 = s_de(P[pid("SN1_p")]) + N5_TRAS_SALIDA
    poner_p("N5", s_n5)
    mover(P[pid("N5")], s_n5, +1)
    # 2. Salida Norte 3 entre Norte 1 y Norte 2 (74 % del camino desde Norte 1, por el video).
    s_n1, s_n2 = s_de(P[pid("N1_p")]), s_de(P[pid("N2_p")])
    s_sn3 = s_n1 + 0.74 * (s_n2 - s_n1)
    poner_p("SN3", s_sn3)
    mover(P[pid("SN3")], s_sn3, -1)
    # 3. Paso al andén sur en el extremo, después de Norte 1.
    s_cx = s_n1 - EXTREMO
    poner_p("CXN", s_cx)
    # La curva del extremo también es una U: media circunferencia del final del andén norte
    # (4 m después de Norte 1) al final del andén sur (Sur 10), con el punto «Curva del extremo»
    # abajo y dos puntos más a los lados.
    cxs, s10p = P[pid("CXN")], P[pid("S10_p")]
    xa, ya = en_eje(s_cx)
    mx2, my2 = (xa + s10p["x"]) / 2, (ya + s10p["y"]) / 2
    r2 = math.dist((xa, ya), (s10p["x"], s10p["y"])) / 2
    ux2, uy2 = (xa - mx2) / r2, (ya - my2) / r2
    cxs["nombre"] = "Curva del extremo (Norte 1 - Sur 10)"
    arco = {}
    for key, nombre, ang in (("CX1", "Curva del extremo, lado norte", 45), ("CXN", None, 90),
                             ("CX3", "Curva del extremo, lado sur", 135)):
        t = math.radians(ang)
        vx, vy = ux2 * math.cos(t) - ex * math.sin(t), uy2 * math.cos(t) - ey * math.sin(t)
        q = P.get(pid(key))
        if q is None:
            q = dict(id=pid(key), nombre=nombre, tipo="referencia", z=0, nivel=0, createdAt=AHORA)
            zona["puntos"].append(q)
            P[q["id"]] = q
        q["x"], q["y"] = round(mx2 + r2 * vx, 3), round(my2 + r2 * vy, 3)
        arco[key] = q

    # 4. La curva de Norte 5 a Sur 6 es una U (video: se sigue la pared, sin esquinas): sus tres
    #    puntos van sobre una media circunferencia entre el final del andén norte y el del sur.
    a_n = P[pid("N5_p")]
    a_s = P[pid("S6_p")]
    mx, my = (a_n["x"] + a_s["x"]) / 2, (a_n["y"] + a_s["y"]) / 2
    r = math.dist((a_n["x"], a_n["y"]), (a_s["x"], a_s["y"])) / 2
    ux, uy = (a_n["x"] - mx) / r, (a_n["y"] - my) / r          # del centro hacia el andén norte
    for key, ang in (("CVN", 45), ("CVA", 90), ("CVS", 135)):
        t = math.radians(ang)
        # gira desde el andén norte hacia el sur pasando por arriba (+e)
        vx, vy = ux * math.cos(t) + ex * math.sin(t), uy * math.cos(t) + ey * math.sin(t)
        P[pid(key)]["x"], P[pid(key)]["y"] = round(mx + r * vx, 3), round(my + r * vy, 3)

    # Conexiones: el pasillo norte se vuelve a encadenar en orden; la curva de Norte 5 parte de su nodo.
    internos = sorted((p for p in zona["puntos"] if p.get("interno") and p["id"].startswith("pt_central_")
                       and p["id"].endswith("_p") and _es_norte(p, P)), key=s_de)
    entrada = P["pt_central_entrada"]
    cadena = sorted(internos + [entrada], key=s_de)
    ids_norte = {p["id"] for p in cadena}
    viejas = zona["conexiones"]
    anchos = {frozenset((c["puntoAId"], c["puntoBId"])): c.get("ancho") for c in viejas}
    nuevas = [c for c in viejas
              if not ({c["puntoAId"], c["puntoBId"]} <= ids_norte)          # tramos del pasillo norte
              and pid("N5") not in (c["puntoAId"], c["puntoBId"])          # N5 colgaba de la curva
              and {c["puntoAId"], c["puntoBId"]} not in [{pid(k) + "_p", pid(k)} for k in ("N5", "SN3", "CXN")]
              and {c["puntoAId"], c["puntoBId"]} != {pid("N5_p"), pid("CVN")}
              and pid("CX1") not in (c["puntoAId"], c["puntoBId"])
              and pid("CX3") not in (c["puntoAId"], c["puntoBId"])
              and {c["puntoAId"], c["puntoBId"]} != {pid("CXN"), pid("S10_p")}]
    k = [0]

    def unir(a, b):
        A, B = P[a], P[b]
        k[0] += 1
        c = dict(id=f"cx_central_v{k[0]}", puntoAId=a, puntoBId=b,
                 distancia=round(math.dist((A["x"], A["y"]), (B["x"], B["y"])), 3), createdAt=AHORA)
        w = anchos.get(frozenset((a, b)))
        if w is not None:
            c["ancho"] = w
        nuevas.append(c)

    for a_, b_ in zip(cadena, cadena[1:]):
        unir(a_["id"], b_["id"])
    for key in ("N5", "SN3"):
        unir(pid(key) + "_p", pid(key))
    unir(pid("CXN_p"), pid("CX1"))
    unir(pid("CX1"), pid("CXN"))
    unir(pid("CXN"), pid("CX3"))
    unir(pid("CX3"), pid("S10_p"))
    unir(pid("N5_p"), pid("CVN"))
    # Distancias de las conexiones que tocan puntos movidos.
    for c in nuevas:
        A, B = P[c["puntoAId"]], P[c["puntoBId"]]
        c["distancia"] = round(math.dist((A["x"], A["y"]), (B["x"], B["y"])), 3)
    zona["conexiones"] = nuevas
    # Nombres de los nodos internos del pasillo norte en orden (desde la curva de Norte 5).
    for i, p in enumerate(sorted(internos, key=s_de, reverse=True), 1):
        p["nombre"] = f"Pasillo norte {i}"
    orden = [P[p["frenteA"]]["nombre"] for p in sorted(internos, key=s_de) if p.get("frenteA") in P]
    reporte("Andén norte (desde el extremo de Norte 1): " + " → ".join(orden))
    return mapa


def _es_norte(p, P):
    return p["nombre"].startswith("Pasillo norte") or p["id"] in ("pt_central_N5_p", "pt_central_SN3_p", "pt_central_CXN_p")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("mapa")
    ap.add_argument("-o", "--salida")
    a = ap.parse_args()
    mapa = json.loads(Path(a.mapa).read_text(encoding="utf-8"))
    ajustar(mapa)
    Path(a.salida or a.mapa).write_text(json.dumps(mapa, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"escrito: {a.salida or a.mapa}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
