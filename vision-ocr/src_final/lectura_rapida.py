
import time

import numpy as np

import ocr_senaletica as ocs
import rutas_circulos as rc

MAG_DETECTOR = 0.7     # resolución del detector de texto: 1.0 = completa, 0.7 = ~1.8x más rápido, 0.5 = ~4x


def _fragmentos(resultados):
    return [ocs.Fragmento(t.strip(), float(p), [list(map(float, pt)) for pt in b])
            for b, t, p in ocs._orden_lectura(resultados) if t.strip()]


def leer_doble(reader, recorte, roi, angulo=None, variantes=("gris", "invertida"),
               leer_rutas=True, decoder="greedy", mag_detector=None):
    """
    Devuelve (lecturas, angulo, rutas_por_variante, tiempos)
      lecturas            : [ocs.Lectura, ...] una por variante (cada una es un voto)
      rutas_por_variante  : [[dict(ruta, x_rel, ...), ...], ...] una lista por variante
      tiempos             : dict con ms de cada etapa (para medir en la Pi)
    """
    p = ocs.PARAMS_OCR
    mag = MAG_DETECTOR if mag_detector is None else mag_detector
    t = {}
    t0 = time.perf_counter()
    info = {}
    imgs = ocs.preprocesar(recorte, variantes, angulo=angulo, info=info)
    x0, y0, x1, y1 = roi
    tx, ty = (x1 - x0) * ocs.TOLERANCIA_ROI, (y1 - y0) * ocs.TOLERANCIA_ROI

    def dentro(x, y):
        px, py = ocs.a_coords_recorte((x, y), info)
        return x0 - tx <= px <= x1 + tx and y0 - ty <= py <= y1 + ty
    t["prep"] = time.perf_counter() - t0

    # 2) círculos de ruta: se leen y se borran en cada variante
    t0 = time.perf_counter()
    circulos = {v: (rc.leer_circulos(reader, img, dentro_roi=dentro) if leer_rutas else [])
                for v, img in imgs.items()}
    limpias = {v: (rc.borrar_circulos(img, circulos[v]) if circulos[v] else img)
               for v, img in imgs.items()}
    t["circulos"] = time.perf_counter() - t0

    # 3) detector UNA vez (variante gris, o la primera disponible)
    t0 = time.perf_counter()
    base = limpias.get("gris", next(iter(limpias.values())))
    h_list, f_list = reader.detect(base, text_threshold=p["text_threshold"], low_text=p["low_text"],
                                   width_ths=p["width_ths"], mag_ratio=mag)
    h_list, f_list = h_list[0], f_list[0]
    t["detector"] = time.perf_counter() - t0

    # 4) reconocedor en cada variante con las mismas cajas
    t0 = time.perf_counter()
    lecturas, rutas = [], []
    for v, img in limpias.items():
        if h_list or f_list:
            res = reader.recognize(img, horizontal_list=h_list, free_list=f_list, decoder=decoder,
                                   allowlist=p["allowlist"], detail=1, paragraph=False)
        else:
            res = []
        frs = [f for f in _fragmentos(res)
               if dentro(sum(q[0] for q in f.bbox) / len(f.bbox), sum(q[1] for q in f.bbox) / len(f.bbox))]
        lecturas.append(ocs.Lectura(v, frs, info["angulo"]))
        rutas.append(circulos[v])          # las rutas salen SOLO de los círculos
    t["reconocedor"] = time.perf_counter() - t0
    t = {k: round(v * 1000) for k, v in t.items()}
    return lecturas, info["angulo"], rutas, t
