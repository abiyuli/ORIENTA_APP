#!/usr/bin/env python3
"""
poner_anchos.py — agrega el ancho caminable ("ancho", m) a las conexiones de una
zona del mapa, para que la app guíe por campo (Estación Central y cualquier
mapa que no sea una "espina").

Uso:
    python datos/mapas-interiores/poner_anchos.py mapa.json anchos.json [-o salida.json]

anchos.json (medidas con wincha):
    {
      "zona": "zn_central_rev",          # id de la zona
      "por_defecto": 2.5,                # ancho de las conexiones no listadas (opcional)
      "conexiones": {                    # por par de puntos, en cualquier orden
        "pt_hall_o|pt_hall_e": 12.0,
        "pt_pasillo_n|pt_anden_n1": 3.0
      },
      "por_nombre": {                    # o por texto en el nombre de los dos puntos
        "Andén norte": 4.0
      }
    }

Reglas: una conexión toma el ancho de "conexiones" si está su par; si no, el de
"por_nombre" si ambos puntos contienen ese texto; si no, "por_defecto" (si se
dio). Las escaleras y ascensores (conexiones entre pisos) no necesitan ancho:
la app las trata como portales. El resto del archivo no se toca.

Solo usa la biblioteca estándar de Python.
"""

import argparse
import json
import sys
from pathlib import Path


def poner_anchos(mapa, cfg, reporte=print):
    zona_id = cfg["zona"]
    zona = next((z for c in mapa.get("centros", []) for z in c.get("zonas", []) if z.get("id") == zona_id), None)
    if zona is None:
        raise SystemExit(f"No existe la zona {zona_id} en el mapa.")
    puntos = {p["id"]: p for p in zona.get("puntos", [])}
    pares = {}
    for clave, w in cfg.get("conexiones", {}).items():
        a, b = clave.split("|")
        pares[frozenset((a.strip(), b.strip()))] = float(w)
    por_nombre = {k.lower(): float(v) for k, v in cfg.get("por_nombre", {}).items()}
    defecto = cfg.get("por_defecto")
    puestos = sin = verticales = 0
    for cx in zona.get("conexiones", []):
        a, b = puntos.get(cx["puntoAId"]), puntos.get(cx["puntoBId"])
        if a is None or b is None:
            continue
        if a.get("nivel", 0) != b.get("nivel", 0) or abs(a.get("z", 0) - b.get("z", 0)) >= 1.2:
            verticales += 1
            continue
        w = pares.get(frozenset((a["id"], b["id"])))
        if w is None:
            for texto, ancho in por_nombre.items():
                if texto in a["nombre"].lower() and texto in b["nombre"].lower():
                    w = ancho
                    break
        if w is None and defecto is not None:
            w = float(defecto)
        if w is None:
            sin += 1
            continue
        if not 0.6 <= w <= 40:
            raise SystemExit(f"Ancho {w} m fuera de rango en {a['nombre']} - {b['nombre']}.")
        cx["ancho"] = round(w, 2)
        puestos += 1
    reporte(f"{zona.get('nombre', zona_id)}: {puestos} conexiones con ancho, {sin} sin ancho "
            f"(usarán 2 m), {verticales} escaleras/ascensores (portales).")
    return mapa


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("mapa")
    ap.add_argument("anchos")
    ap.add_argument("-o", "--salida", help="archivo de salida (por defecto, sobrescribe el mapa)")
    a = ap.parse_args()
    mapa = json.loads(Path(a.mapa).read_text(encoding="utf-8"))
    cfg = json.loads(Path(a.anchos).read_text(encoding="utf-8"))
    poner_anchos(mapa, cfg)
    Path(a.salida or a.mapa).write_text(json.dumps(mapa, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"escrito: {a.salida or a.mapa}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
