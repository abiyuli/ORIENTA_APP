#!/usr/bin/env python3
"""
dibujar_croquis.py — dibuja el croquis interno de una zona del mapa (vista de arriba):
pasillos con su ancho real, embarques, salidas, curvas y la entrada.

Uso:
    python datos/mapas-interiores/dibujar_croquis.py aura_mapas_limpio.json zn_central_rev croquis_central.png
Necesita matplotlib (pip install matplotlib).
"""
import json
import math
import re
import sys

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402

AZUL, ROJO, VERDE, GRIS, NEGRO = "#004499", "#9A0000", "#005A2B", "#B8BEC8", "#111111"


def dibujar(mapa, zona_id, salida, titulo=None, nota=None):
    zona = next(z for c in mapa["centros"] for z in c["zonas"] if z["id"] == zona_id)
    P = {p["id"]: p for p in zona["puntos"]}
    xs = [p["x"] for p in zona["puntos"]]
    ys = [p["y"] for p in zona["puntos"]]
    ancho_fig = max(xs) - min(xs) + 30
    alto_fig = max(ys) - min(ys) + 20
    k = 0.11
    fig, ax = plt.subplots(figsize=(max(8, ancho_fig * k * 1.6), max(10, alto_fig * k)))
    ax.set_aspect("equal")
    ax.axis("off")
    # Pasillos: cada conexión con su ancho caminable (escala real).
    for c in zona["conexiones"]:
        a, b = P[c["puntoAId"]], P[c["puntoBId"]]
        w = c.get("ancho") or 2.0
        ax.plot([a["x"], b["x"]], [a["y"], b["y"]], color=GRIS, linewidth=w * 72 * k * 1.0,
                solid_capstyle="round", zorder=1)
    for c in zona["conexiones"]:
        a, b = P[c["puntoAId"]], P[c["puntoBId"]]
        ax.plot([a["x"], b["x"]], [a["y"], b["y"]], color="#FFFFFF", linewidth=0.8, zorder=2, linestyle=":")
    # Puntos con nombre.
    for p in zona["puntos"]:
        if p.get("interno"):
            continue
        n = p["nombre"]
        if p["tipo"] == "destino":
            col, mk, sz = AZUL, "s", 70
            m = re.match(r"Embarque (\w+) (\d+)\s*(\(.*\))?", n)
            etiqueta = f"{m.group(1)} {m.group(2)} {m.group(3) or ''}".strip() if m else n
        elif n.startswith("Salida"):
            col, mk, sz, etiqueta = VERDE, "^", 60, n
        elif p["tipo"] in ("origen", "entrada"):
            col, mk, sz, etiqueta = ROJO, "*", 160, n
        else:
            col, mk, sz, etiqueta = NEGRO, "o", 25, n
        ax.scatter([p["x"]], [p["y"]], c=col, marker=mk, s=sz, zorder=3, edgecolors="white", linewidths=0.8)
        # Etiqueta hacia afuera del óvalo.
        cx = sum(xs) / len(xs)
        dx = 2.5 if p["x"] >= cx else -2.5
        ax.text(p["x"] + dx, p["y"], etiqueta, fontsize=9, color=col, va="center",
                ha="left" if dx > 0 else "right", zorder=4, fontweight="bold" if p["tipo"] == "destino" else None)
    # Barra de escala de 10 m.
    x0, y0 = min(xs), min(ys) - 8
    ax.plot([x0, x0 + 10], [y0, y0], color=NEGRO, linewidth=2)
    ax.text(x0 + 5, y0 - 2, "10 m", ha="center", va="top", fontsize=9)
    ax.set_title(titulo or zona["nombre"], fontsize=13, color=NEGRO, loc="left")
    if nota:
        fig.text(0.02, 0.01, nota, fontsize=8, color="#444444", va="bottom", wrap=True)
    fig.savefig(salida, dpi=150, bbox_inches="tight", facecolor="white")
    plt.close(fig)


if __name__ == "__main__":
    mapa = json.load(open(sys.argv[1], encoding="utf-8"))
    dibujar(mapa, sys.argv[2], sys.argv[3], *(sys.argv[4:6]))
    print("escrito:", sys.argv[3])
