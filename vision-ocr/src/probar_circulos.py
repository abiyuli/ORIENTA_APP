"""
probar_circulos.py — diagnóstico con una FOTO real: ¿se leen las rutas en círculos?

Compara, letrero por letrero:
  ANTES : el OCR del letrero completo (como pruebaOCR4) + léxico
  AHORA : rutas leídas en cada círculo por separado + texto leído con los círculos borrados
y guarda una imagen 'diag_circulos_<foto>_<n>.png' por letrero con:
  verde = círculo de ruta aceptado | rojo = descartado (con el motivo en la terminal)

Uso (en la Pi o en la PC, con el venv activado):
  python probar_circulos.py foto.jpg              -> busca los letreros con YOLO (best.pt)
  python probar_circulos.py recorte.jpg --todo    -> la foto YA es el letrero (sin YOLO)
"""

import os
import sys
import warnings

warnings.filterwarnings("ignore")

import cv2
import numpy as np

import ocr_senaletica as ocs
import rutas_circulos as rc

MODELO = "best.pt"
CLASE = "metro signage"
CONF_YOLO = 0.25
LEXICO = "lexico_estaciones.txt"
MAPA = "aura_mapas.json"
P = {"decoder": "greedy"}


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        return
    ruta = sys.argv[1]
    frame = cv2.imread(ruta)
    if frame is None:
        raise SystemExit(f"No se pudo leer {ruta}")

    import easyocr
    print("Cargando EasyOCR...")
    reader = easyocr.Reader(["es"], gpu=False, verbose=False)
    lexico = ocs.cargar_lexico(LEXICO)
    puntos = []
    if os.path.isfile(MAPA):
        import mapa_puntos as mapa
        puntos = mapa.cargar_puntos(MAPA)
        lexico, _ = mapa.ampliar_lexico(lexico, puntos)

    if "--todo" in sys.argv:
        cajas = [(0, 0, frame.shape[1], frame.shape[0])]
    else:
        from ultralytics import YOLO
        model = YOLO(MODELO)
        ids = [k for k, v in model.names.items() if v == CLASE]
        r = model(frame, conf=CONF_YOLO, classes=ids, verbose=False)[0]
        cajas = [tuple(map(int, b.xyxy[0])) for b in r.boxes]
    print(f"{len(cajas)} letrero(s)")

    base = os.path.splitext(os.path.basename(ruta))[0]
    for i, caja in enumerate(cajas, 1):
        recorte, roi = ocs.recortar_con_margen(frame, caja, devolver_roi=True)
        print(f"\n=== Letrero {i}  ({caja[2] - caja[0]}x{caja[3] - caja[1]} px) ===")

        # ANTES
        lects, _ = ocs.leer_recorte(reader, recorte, ("gris", "invertida"), params=P, roi=roi)
        for L in lects:
            print(f"  ANTES [{L.variante:9s}] " + " | ".join(f"'{f.texto}' {f.conf:.2f}" for f in L.fragmentos))
        print(f"  ANTES => '{ocs.votar(lects, lexico, 75, 0.30).texto}'   (rutas: el léxico las elimina)")

        # AHORA
        paneles, hist, lects2 = [], [], []
        for v in ("gris", "invertida"):
            info = {}
            g = ocs.preprocesar(recorte, (v,), info=info)[v]
            circ, det = rc.leer_circulos(reader, g, devolver_detalle=True)
            borrada = rc.borrar_circulos(g, circ)
            frs = ocs.ocr_imagen(reader, borrada, P)
            lects2.append(ocs.Lectura(v, frs))
            hist.append(circ + rc.rutas_de_fragmentos(frs, g.shape[1]))
            print(f"  AHORA [{v:9s}] texto: " + " | ".join(f"'{f.texto}' {f.conf:.2f}" for f in frs))
            for x, y, r, t, c, motivo in det:
                if motivo in ("ok", "sin ruta adentro", "fuera de la fila", "más chico que los demás (letra)"):
                    print(f"      círculo x={x:4d} r={r:3d}: '{t}' {c:.2f} -> {motivo}")
            vis = cv2.cvtColor(g, cv2.COLOR_GRAY2BGR)
            for x, y, r, t, c, motivo in det:
                if motivo == "ok":
                    cv2.circle(vis, (x, y), r, (0, 200, 0), 2)
                    cv2.putText(vis, t, (x - r, y - r - 4), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 200, 0), 2)
                elif motivo in ("sin ruta adentro", "fuera de la fila", "más chico que los demás (letra)"):
                    cv2.circle(vis, (x, y), r, (0, 0, 220), 1)
            paneles += [vis, cv2.cvtColor(borrada, cv2.COLOR_GRAY2BGR)]
        rutas = rc.votar_rutas(hist)
        texto = ocs.votar(lects2, lexico, 75, 0.30).texto
        print(f"  AHORA => texto '{texto}'   rutas {rutas}")
        if puntos:
            r = mapa.buscar_punto(texto, puntos, rutas=rutas)
            print(f"  PUNTO DEL MAPA => {r[0].nombre!r} ({r[0].centro})" if r else "  PUNTO DEL MAPA => ninguno")

        ancho = max(p.shape[1] for p in paneles)
        paneles = [cv2.copyMakeBorder(p, 0, 6, 0, ancho - p.shape[1], cv2.BORDER_CONSTANT, value=(40, 40, 40))
                   for p in paneles]
        salida = f"diag_circulos_{base}_{i}.png"
        cv2.imwrite(salida, np.vstack(paneles))
        print(f"  imagen: {salida}  (gris / gris sin círculos / invertida / invertida sin círculos)")


if __name__ == "__main__":
    main()
