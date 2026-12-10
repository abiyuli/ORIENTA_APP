"""
orienta_vision_ble.py (v2.3) — visión de ORIENTA controlada por la app.

Uso:
  sudo -E ~/orienta/venv/bin/python orienta_vision_ble.py              -> cámara web
  sudo -E ~/orienta/venv/bin/python orienta_vision_ble.py video.mp4    -> video grabado
  (sin sudo también corre, pero sin Bluetooth). Sin pantalla: instalar_servicio.sh

Teclas:  L o Enter = anunciar letrero  |  Q o ESC = salir  |  Enter en la terminal = anunciar
         1/2/3/4 = probar modo reposo/camino/estacion/anden SIN celular (solo con ventana)
Necesita en la misma carpeta: best.pt, ocr_senaletica.py, lexico_estaciones.txt, aura_mapas.json,
                              mapa_puntos.py (con cargar_alias), puente_ble.py (v2.2, con tam),
                              rutas_circulos.py, lectura_rapida.py

v2.3 (23/11/2026): grabación automática del equipo de visión (GrabadorVideo: archivos de
  5 min en ~/orienta/grabaciones, en un hilo aparte, borra lo más antiguo si falta espacio)
  + lo de v2.2 que faltaba en esa versión: ALIAS, "tam" del letrero y dirección en LEER.
v2.2 (7/11/2026, equipo de visión + revisión):
  - ROI = corredor TRAPEZOIDAL (perspectiva del piso), umbral de invasión 0,12.
    La fracción cubierta se calcula con una imagen integral (mismo resultado, O(1) por caja).
  - "coincide" vale para CUALQUIER puerta del embarque objetivo (mapa con varias puertas).
  - ALIAS (aura_alias_ocr.json, opcional) + revisión de líneas y empates (mapa_puntos.py).
  - El letrero manda "tam" (ancho de la caja / ancho de la imagen): la app solo corrige la
    posición con letreros CERCANOS (ver FusionLetrero.js).
v2.1: OCR rápido (lectura_rapida), rutas en elipses, ESPERAR_APP (pausa sin app).
v2.0 — LA APP MANDA (ver puente_ble.py y CONTRATO_BLE.md):
  MODO:reposo    YOLO y OCR quietos (en el bus). Ahorra batería y calor.
  MODO:camino    solo YOLO: obstáculos + podotáctil obstruida. OCR solo con LEER.
  MODO:estacion  YOLO + OCR automático; el letrero se compara con OBJETIVO:<pt_id>.
  MODO:anden     como estacion + podotáctil libre (= borde del andén).
  App conectada pero sin MODO (APK viejo), o sin Bluetooth: MODO_SIN_APP (todo encendido).
  ESPERAR_APP = True y sin app: pausa total (las teclas 1-4 permiten probar igual).
"""
import multiprocessing as mp
import os
import queue
import shutil
import sys
import threading
import time
import warnings
from collections import deque
from multiprocessing import shared_memory

warnings.filterwarnings("ignore")

import cv2
import numpy as np

import mapa_puntos as mapa
import ocr_senaletica as ocs
import lectura_rapida as lr
import rutas_circulos as rc


# ============================ CONFIGURACIÓN ============================
FUENTE = sys.argv[1] if len(sys.argv) > 1 else 0   # 0 = cámara web (prueba 1 o 2)
MODELO = "best.pt"              # "best_ncnn_model" = YOLO bastante más rápido en la Pi
ANCHO_CAM, ALTO_CAM = 1280, 720
IMGSZ = 640                     # 480 o 416 = más detecciones por segundo

# Reparto de núcleos (Raspberry Pi 5 = núcleos 0, 1, 2, 3)
NUCLEOS_CAMARA = {0}
NUCLEOS_YOLO = {1, 2}
NUCLEOS_OCR = {3}

# --- 1. Seguridad ---
CLASES_OBSTRUCCION = {"person", "obstacle", "ATU personal"}
CONF_OBSTRUCCION = 0.50
# ROI = "corredor" trapezoidal por donde va a pasar el usuario (fracciones del frame).
# Más angosto arriba (lejos) y más ancho abajo (cerca), como se ve el piso en perspectiva.
#   ROI_Y_ARRIBA  : borde superior (0 = tope de la imagen, 1 = abajo). Más alto = ignora lo lejano.
#   ROI_X_ARRIBA  : (izq, der) del borde superior
#   ROI_X_ABAJO   : (izq, der) del borde inferior (y = 1.0)
# Para ajustar en campo: angostar = valores más cercanos a 0.5; ensanchar = más lejos de 0.5.
ROI_Y_ARRIBA = 0.62
ROI_X_ARRIBA = (0.42, 0.58)
ROI_X_ABAJO = (0.30, 0.70)
# Fracción del área de la ROI que debe quedar cubierta por UN objeto para contar como invasión.
# La ROI ahora es más chica, así que se baja de 0.15 a 0.12 (un obstáculo a ~3 m igual se detecta).
UMBRAL_INVASION = 0.12
MAX_EDAD_DETECCION = 1.0        # s: si YOLO no responde en este tiempo, se avisa en pantalla
# Confirmación por TIEMPO (para no avisar por una persona que solo cruza):
TIEMPO_OBSTRUIDO_S = 1.0        # el obstáculo debe seguir en la ROI este tiempo para avisar "obstruido"
TIEMPO_LIBRE_S = 0.6            # el camino debe verse libre este tiempo para volver a "libre"
HUECO_PERMITIDO_S = 0.4         # detecciones perdidas de hasta este tiempo no reinician la cuenta

# --- 2. Orientación (valores calibrados en pruebaOCR4) ---
CLASE_LETRERO = "metro signage"
CONF_LETRERO = 0.25
CONF_OCR = 0.30
UMBRAL_LEXICO = 75
VARIANTES = ("gris", "invertida")   # cada pasada lee las dos (2 votos)
DECODER = "greedy"
LEXICO = "lexico_estaciones.txt"
ANCHO_MIN_LETRERO = 0.08
FRAMES_ESTABLE = 1              # frames viendo el letrero antes de mandarlo al OCR
VOTOS_MAX = 4                   # = 2 pasadas (cada pasada da 2 votos: gris + invertida)
OLVIDO_LETRERO = 2.0
IOU_MISMO_LETRERO = 0.20
RESULTADO_VIGENTE = 8.0
VERBOSE_OCR = False
LEER_RUTAS = True               # leer los números/letras de ruta dentro de los círculos
MAG_DETECTOR = 0.7              # detector de texto a 70 % de resolución (1.0 = completa; 0.5 = más rápido aún)
MIN_VOTOS_RUTA = 2              # una ruta cuenta si aparece en >= 2 de las últimas lecturas

# --- 3. Mapa: puntos de aura_mapas.json que se buscan en los letreros ---
MAPA = "aura_mapas.json"
CENTRO = None                   # id o nombre del centro (p. ej. "ct_2e327e2c5709"); None = todos.
                                # La app también lo puede fijar con la orden "CENTRO:<id>".
UMBRAL_PUNTO = 80               # similitud mínima para puntos que no son embarques
SOLO_CONFIABLE = True           # solo lecturas CONFIABLE identifican un punto (más seguro)
PUNTO_VIGENTE_S = 5.0           # s que se sigue enviando el punto después de la última lectura
ALIAS = "aura_alias_ocr.json"   # textos reales de los letreros (opcional; si no existe, no pasa nada)
AGREGAR_PUNTOS_AL_LEXICO = True # agrega al léxico los nombres del mapa ("Puerta", "Entrada #"...)

# --- 4. Bluetooth (puente_ble.py) ---
USAR_BLE = True
ESPERAR_APP = True              # no detectar NADA hasta que la app se conecte y salude (HOLA)
MENSAJES_ANTERIORES = True      # envía "camino", "letrero", "podotactil" (los usa la app)

# --- 5. Control desde la app (v2.0) ---
MODO_SIN_APP = "estacion"       # modo si no hay Bluetooth, o la app conectada no manda MODO (APK viejo)
LEER_VENTANA_S = 6.0            # LEER fuera de estación/andén: el OCR se enciende hasta este tiempo
SOLO_CONFIABLE_AUTO = True      # letreros AUTOMÁTICOS: solo los CONFIABLES (menos voz de más).
                                # Con LEER se manda lo mejor que haya, aunque sea "posible".
CODIGO_MODO = {"reposo": 0, "camino": 1, "estacion": 2, "anden": 3}
MODOS_OCR_AUTO = ("estacion", "anden")
MODOS_SEGURIDAD = ("camino", "estacion", "anden")
CLASE_PERSONAL = "ATU personal"
CONF_PERSONAL = 0.50
CLASES_PODOTACTIL = {"free tactile paving": "libre", "obstructed tactile paving": "obstruido"}
CONF_PODOTACTIL = 0.50

# --- Pantalla / terminal ---
MOSTRAR_VENTANA = bool(os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY"))
INTERVALO_ESTADISTICAS = 10     # s entre líneas [STATS] en la terminal (0 = no mostrar)

# --- Grabación automática (cada vez que arranca el programa) ---
GRABAR_SIEMPRE = True           # graba un video desde que arranca hasta que se cierra
CARPETA_GRABACIONES = "grabaciones"   # carpeta dentro de ~/orienta
GRABAR_ANOTADO = True           # True = con cajas, ROI y franjas; False = imagen limpia de la cámara
FPS_GRABACION = 15              # cuadros por segundo del video (15 alcanza y cuesta la mitad que 30)
ESCALA_GRABACION = 0.75         # 1280x720 -> 960x540 (menos CPU y menos espacio)
MINUTOS_POR_ARCHIVO = 5         # archivos cortos: si se corta la luz, solo se pierde el último
MIN_LIBRE_GB = 2.0              # si queda menos espacio, se borran las grabaciones más antiguas
NOMBRE_VENTANA = "ORIENTA - Vision en vivo"
# =======================================================================

VERDE = (67, 148, 83)
ROJO = (71, 71, 203)
AMBAR = (0, 190, 255)
NARANJA = (0, 140, 200)
GRIS = (150, 150, 150)
GRIS_OSCURO = (60, 60, 60)
BLANCO = (255, 255, 255)
NEGRO = (0, 0, 0)

NOMBRES_ES = {
    "person": "persona",
    "obstacle": "obstaculo",
    "ATU personal": "personal ATU",
    "metro signage": "letrero",
    "free tactile paving": "podotactil libre",
    "obstructed tactile paving": "podotactil obstruido",
}


def direccion(x1, x2, ancho):
    """Tercio de la imagen donde está la caja (cámara al cuello, mirando al frente)."""
    c = (x1 + x2) / 2 / max(ancho, 1)
    return "izq" if c < 0.33 else "der" if c > 0.66 else "frente"


def poligono_roi(w, h):
    """Vértices (x, y) en píxeles del corredor trapezoidal: arriba-izq, arriba-der, abajo-der, abajo-izq."""
    ya, yb = int(h * ROI_Y_ARRIBA), h - 1
    return np.array([
        (int(w * ROI_X_ARRIBA[0]), ya), (int(w * ROI_X_ARRIBA[1]), ya),
        (int(w * ROI_X_ABAJO[1]), yb), (int(w * ROI_X_ABAJO[0]), yb)], dtype=np.int32)


def mascara_roi(w, h):
    """Máscara binaria (h x w, 0/1) del trapecio. Se calcula una sola vez."""
    m = np.zeros((h, w), np.uint8)
    cv2.fillPoly(m, [poligono_roi(w, h)], 1)
    return m


def integral_roi(mascara):
    """Imagen integral (h+1 x w+1) de la máscara: la suma de cualquier caja sale con 4 lecturas."""
    return cv2.integral(mascara)


def invasion_roi(integral, area_roi, x1, y1, x2, y2):
    """Fracción de la ROI cubierta por la caja (x1, y1, x2, y2). Igual a sumar la máscara en la
    caja, pero sin recorrer sus píxeles (una persona cerca ocupa cientos de miles)."""
    h, w = integral.shape[0] - 1, integral.shape[1] - 1
    x1, y1, x2, y2 = max(0, x1), max(0, y1), min(w, x2), min(h, y2)
    if x1 >= x2 or y1 >= y2:
        return 0.0
    suma = integral[y2, x2] - integral[y1, x2] - integral[y2, x1] + integral[y1, x1]
    return float(suma) / area_roi


def fijar_nucleos(nucleos, nombre):
    """Fija el proceso actual a esos núcleos (solo Linux). Devuelve un texto para el log."""
    try:
        total = os.cpu_count() or 1
        if nucleos and max(nucleos) < total:
            os.sched_setaffinity(0, nucleos)
            return f"{nombre}: núcleos {sorted(nucleos)}"
        return f"{nombre}: sin fijar (la CPU tiene {total} núcleos)"
    except (AttributeError, OSError):
        return f"{nombre}: sin fijar (no soportado)"


# ======================================================================
# PROCESO YOLO (núcleos 1-2)
# ======================================================================
def proceso_yolo(shm_nombre, forma, lock, id_frame, t_frame, parar, q_det, q_ocr, ocr_libre,
                 modo_v, forzar_v):
    """
    modo_v   : código del modo (CODIGO_MODO) que fija el proceso principal.
    forzar_v : hora hasta la que YOLO + OCR deben trabajar aunque el modo no lo pida (LEER).
    """
    log = fijar_nucleos(NUCLEOS_YOLO, "YOLO")
    shm = None
    try:
        import torch
        torch.set_num_threads(max(1, len(NUCLEOS_YOLO)))
        cv2.setNumThreads(1)
        from ultralytics import YOLO

        model = YOLO(MODELO, task="detect")
        names = model.names
        id_obst = {k for k, v in names.items() if v in CLASES_OBSTRUCCION}
        id_letrero = {k for k, v in names.items() if v == CLASE_LETRERO}
        conf_min = min(CONF_OBSTRUCCION, CONF_LETRERO)

        shm = shared_memory.SharedMemory(name=shm_nombre)
        buf = np.ndarray(forma, dtype=np.uint8, buffer=shm.buf)
        h, w = forma[:2]
        mask_roi = mascara_roi(w, h)
        area_roi = max(1, int(mask_roi.sum()))
        integral = integral_roi(mask_roi)

        model(np.zeros(forma, np.uint8), imgsz=IMGSZ, verbose=False)   # calentamiento
        q_det.put(("listo", f"{log}, {torch.get_num_threads()} hilos de torch"))

        sesion, frames_letrero = 0, 0
        ultima_caja, t_ultimo_letrero = None, -1e9
        ultimo_id = -1

        cod_reposo = CODIGO_MODO["reposo"]
        cods_ocr = {CODIGO_MODO[m] for m in MODOS_OCR_AUTO}
        while not parar.is_set():
            # modo pedido por la app: en reposo no se gasta CPU (salvo un LEER)
            modo = modo_v.value
            forzado = time.time() < forzar_v.value
            if modo == cod_reposo and not forzado:
                frames_letrero = 0
                time.sleep(0.05)
                continue
            ocr_permitido = modo in cods_ocr or forzado

            # esperar un frame NUEVO de la cámara
            if id_frame.value == ultimo_id:
                time.sleep(0.002)
                continue
            with lock:                              # copia rápida (~1-2 ms) y suelta el candado
                frame = buf.copy()
                ultimo_id = id_frame.value
                t_captura = t_frame.value

            t0 = time.time()
            r = model(frame, imgsz=IMGSZ, conf=conf_min, verbose=False)[0]
            ms = (time.time() - t0) * 1000

            cajas, causas, letreros = [], set(), []
            personal_dir, personal_area = None, 0
            podo_estado, podo_dir, podo_area = None, None, 0
            b = r.boxes
            if len(b):
                xyxy = b.xyxy.cpu().numpy().astype(int)
                confs = b.conf.cpu().numpy()
                clss = b.cls.cpu().numpy().astype(int)
                for (x1, y1, x2, y2), conf, c in zip(xyxy, confs, clss):
                    x1, y1, x2, y2, c, conf = int(x1), int(y1), int(x2), int(y2), int(c), float(conf)
                    nombre = names[c]
                    area = (x2 - x1) * (y2 - y1)
                    # personal ATU y vía podotáctil: el más grande (= el más cercano) manda
                    if nombre == CLASE_PERSONAL and conf >= CONF_PERSONAL and area > personal_area:
                        personal_dir, personal_area = direccion(x1, x2, w), area
                    if nombre in CLASES_PODOTACTIL and conf >= CONF_PODOTACTIL and area > podo_area:
                        podo_estado, podo_dir, podo_area = CLASES_PODOTACTIL[nombre], direccion(x1, x2, w), area
                    if c in id_obst and conf >= CONF_OBSTRUCCION:
                        invade = invasion_roi(integral, area_roi, x1, y1, x2, y2) >= UMBRAL_INVASION
                        if invade:
                            causas.add(NOMBRES_ES.get(nombre, nombre))
                        cajas.append((x1, y1, x2, y2, nombre, conf, "obst", invade))
                    elif c in id_letrero and conf >= CONF_LETRERO:
                        letreros.append((x1, y1, x2, y2))
                        cajas.append((x1, y1, x2, y2, nombre, conf, "letrero", False))
                    elif conf >= CONF_OBSTRUCCION:
                        cajas.append((x1, y1, x2, y2, nombre, conf, "otro", False))

            # seguir el letrero más grande y mandarlo al OCR cuando esté libre
            ahora = time.time()
            candidatos = [l for l in letreros if (l[2] - l[0]) >= ANCHO_MIN_LETRERO * w]
            caja_sig = None
            if candidatos:
                caja_sig = max(candidatos, key=lambda l: (l[2] - l[0]) * (l[3] - l[1]))
                if (ultima_caja is None or ahora - t_ultimo_letrero > OLVIDO_LETRERO
                        or ocs.iou(caja_sig, ultima_caja) < IOU_MISMO_LETRERO):
                    sesion += 1
                    frames_letrero = 0
                frames_letrero += 1
                ultima_caja, t_ultimo_letrero = caja_sig, ahora
                if ocr_permitido and ocr_libre.is_set() and frames_letrero >= FRAMES_ESTABLE:
                    recorte, roi = ocs.recortar_con_margen(frame, caja_sig, devolver_roi=True)
                    if recorte.size > 0:
                        try:
                            q_ocr.put_nowait((sesion, recorte.copy(), roi))
                            ocr_libre.clear()
                        except queue.Full:
                            pass
            else:
                frames_letrero = 0

            q_det.put(("det", dict(id=ultimo_id, t_captura=t_captura, cajas=cajas,
                                   causas=sorted(causas), letrero=caja_sig, ms=ms, ancho=w,
                                   personal=personal_dir, podo_estado=podo_estado, podo_dir=podo_dir)))
    except KeyboardInterrupt:
        pass
    except Exception as e:
        q_det.put(("error", f"YOLO se detuvo: {e}"))
    finally:
        if shm is not None:
            shm.close()


# ======================================================================
# PROCESO OCR (núcleo 3)
# ======================================================================
def proceso_ocr(q_ocr, q_res, ocr_libre, parar):
    log = fijar_nucleos(NUCLEOS_OCR, "OCR")
    try:
        try:
            import torch
            torch.set_num_threads(max(1, len(NUCLEOS_OCR)))
        except Exception:
            pass
        cv2.setNumThreads(1)
        try:
            import easyocr
            t0 = time.time()
            reader = easyocr.Reader(["es"], gpu=False, verbose=False)
            lexico = ocs.cargar_lexico(LEXICO)
            if AGREGAR_PUNTOS_AL_LEXICO and os.path.isfile(MAPA):
                puntos_lex = mapa.cargar_puntos(MAPA)
                mapa.cargar_alias(puntos_lex, ALIAS)        # los alias también entran al léxico
                lexico, cambios = mapa.ampliar_lexico(lexico, puntos_lex)
                if cambios:
                    log += f", léxico + mapa: {', '.join(cambios)}"
        except Exception as e:
            q_res.put(("error", f"No se pudo iniciar EasyOCR: {e}"))
            return
        q_res.put(("listo", f"{log}, EasyOCR cargado en {time.time() - t0:.1f} s"))
        ocr_libre.set()

        historial = deque(maxlen=VOTOS_MAX)
        hist_rutas = deque(maxlen=VOTOS_MAX)
        sesion_actual, angulo = None, None

        while not parar.is_set():
            try:
                msg = q_ocr.get(timeout=0.2)
            except queue.Empty:
                continue
            if msg is None:
                break
            sesion, recorte, roi = msg
            if sesion != sesion_actual:          # letrero nuevo -> votación desde cero
                historial.clear()
                hist_rutas.clear()
                sesion_actual, angulo = sesion, None
            t0 = time.time()
            try:
                # UNA pasada = detector una vez + reconocedor en gris e invertida = 2 votos
                lecturas, angulo, rutas_v, tiempos = lr.leer_doble(
                    reader, recorte, roi, angulo, VARIANTES, LEER_RUTAS, DECODER, MAG_DETECTOR)
                historial.extend(lecturas)
                hist_rutas.extend(rutas_v)
                res = ocs.votar(list(historial), lexico, UMBRAL_LEXICO, CONF_OCR)
                rutas = rc.votar_rutas(list(hist_rutas), MIN_VOTOS_RUTA)
                q_res.put(("lectura", dict(
                    texto=res.texto if res.validado else "",   # sin léxico = no se anuncia
                    confiable=res.confiable, votos=res.votos, total=res.total,
                    rutas=rutas, rutas_confiables=len(hist_rutas) >= 2,
                    rutas_crudas=[[c["ruta"] for c in r] for r in rutas_v],
                    crudo=" / ".join(L.texto(CONF_OCR) for L in lecturas), variante="gris+invertida",
                    tiempos=tiempos, dur=time.time() - t0, t=time.time())))
            except Exception as e:
                q_res.put(("error", f"lectura fallida: {e}"))
            finally:
                ocr_libre.set()
    except KeyboardInterrupt:
        pass


# ======================================================================
# PROCESO PRINCIPAL (núcleo 0): cámara, pantalla, teclas
# ======================================================================
class FiltroCamino:
    """
    Confirma el estado del camino por TIEMPO, no por un solo frame:
      - "obstruido" solo si algo invade la ROI durante TIEMPO_OBSTRUIDO_S seguidos
        (se toleran huecos de hasta HUECO_PERMITIDO_S por detecciones perdidas),
      - "libre" solo si no hay nada durante TIEMPO_LIBRE_S seguidos.
    Una persona que cruza delante en menos de TIEMPO_OBSTRUIDO_S no genera aviso.
    """

    def __init__(self):
        self.estado = None            # None (aún nada) | True obstruido | False libre
        self.causas = []
        self.t_inicio_obst = None     # desde cuándo se ve algo en la ROI
        self.t_ultimo_obst = None
        self.t_inicio_libre = None    # desde cuándo no se ve nada

    def actualizar(self, t, obstruido, causas):
        if obstruido:
            if self.t_inicio_obst is None:
                self.t_inicio_obst = t
            self.t_ultimo_obst = t
            self.t_inicio_libre = None
            self.causas = list(causas)
        else:
            if self.t_inicio_libre is None:
                self.t_inicio_libre = t
            if self.t_ultimo_obst is not None and t - self.t_ultimo_obst > HUECO_PERMITIDO_S:
                self.t_inicio_obst = None
        cambio = None
        # se mide hasta la ÚLTIMA vez que se vio el obstáculo (no hasta ahora)
        if self.estado is not True and self.t_inicio_obst is not None \
                and self.t_ultimo_obst - self.t_inicio_obst >= TIEMPO_OBSTRUIDO_S:
            self.estado, cambio = True, True
        elif self.estado is not False and self.t_inicio_libre is not None \
                and t - self.t_inicio_libre >= TIEMPO_LIBRE_S:
            self.estado, cambio = False, False
            self.t_inicio_obst = None
        return cambio

    def progreso(self, t):
        """Segundos que lleva el obstáculo en la ROI sin confirmarse (para la pantalla)."""
        if self.estado is True or self.t_inicio_obst is None:
            return None
        return self.t_ultimo_obst - self.t_inicio_obst


class EstadoOCR:
    def __init__(self):
        self.listo = False
        self.ultimo = None
        self.dur_media = None

    def actualizar(self, q_res):
        """Recoge resultados del OCR; devuelve las lecturas nuevas validadas por el léxico."""
        nuevas = []
        while True:
            try:
                tipo, dato = q_res.get_nowait()
            except queue.Empty:
                return nuevas
            if tipo == "listo":
                self.listo = True
                print(f"[OCR] Listo ({dato})")
            elif tipo == "error":
                print(f"[OCR] {dato}")
            elif tipo == "lectura":
                d = dato["dur"]
                self.dur_media = d if self.dur_media is None else 0.8 * self.dur_media + 0.2 * d
                if VERBOSE_OCR:
                    print(f"[OCR] {d:.2f} s {dato.get('tiempos', '')} | crudo: '{dato['crudo']}' "
                          f"círculos {dato['rutas_crudas']} -> '{dato['texto']}' "
                          f"({dato['votos']}/{dato['total']}) rutas {dato['rutas']}")
                if dato["texto"] or dato["rutas"]:
                    self.ultimo = dato
                    nuevas.append(dato)


def estado_de(lec):
    return "CONFIABLE" if lec["confiable"] else "POSIBLE"


def texto_rutas(lec):
    return " ".join(lec.get("rutas") or [])


def anunciar(ocr, punto=None):
    """Muestra en la terminal la lectura actual y el punto del mapa (si lo hay)."""
    if punto is not None:
        print(f"[MAPA] Punto actual: {punto.nombre}   ({punto.centro} / {punto.zona}, id {punto.id})")
    u = ocr.ultimo
    if not ocr.listo:
        print("[LETRERO] El OCR todavía se está cargando...")
    elif u is None:
        print("[LETRERO] Todavía no se ha leído ningún letrero.")
    else:
        edad = time.time() - u["t"]
        aviso = "" if edad <= RESULTADO_VIGENTE else f"  (leído hace {edad:.0f} s)"
        rutas = f"   rutas: {texto_rutas(u)}" if u.get("rutas") else ""
        print(f"[LETRERO] {u['texto'] or '(sin texto)'}{rutas}   "
              f"[{estado_de(u)}, {u['votos']}/{u['total']} lecturas]{aviso}")


def datos_punto(p, objetivo_id, objetivo_punto=None):
    """Campos del punto del mapa para el mensaje 'letrero' (vacío si no hay punto).
    coincide = es el embarque objetivo, en CUALQUIERA de sus puertas."""
    if p is None:
        return {}
    d = {"punto": p.id, "nombre": p.nombre}
    if objetivo_id:
        d["coincide"] = p.id == objetivo_id or mapa.mismo_embarque(p, objetivo_punto)
    return d


def escuchar_terminal(evento):
    try:
        for _ in sys.stdin:
            evento.set()
    except Exception:
        pass


def texto_con_fondo(img, texto, x, y, color_fondo, escala=0.6, color_texto=NEGRO):
    texto = ocs.texto_para_opencv(texto)
    grosor = max(1, int(escala * 2))
    (tw, th), base = cv2.getTextSize(texto, cv2.FONT_HERSHEY_SIMPLEX, escala, grosor)
    x = int(max(0, min(x, img.shape[1] - tw - 6)))
    y = int(max(th + base + 4, min(y, img.shape[0] - 2)))
    cv2.rectangle(img, (x, y - th - base - 4), (x + tw + 6, y + 2), color_fondo, -1)
    cv2.putText(img, texto, (x + 3, y - base), cv2.FONT_HERSHEY_SIMPLEX, escala, color_texto, grosor)


def franja(img, y1, y2, color, texto, escala, derecha=""):
    cv2.rectangle(img, (0, y1), (img.shape[1], y2), color, -1)
    grosor = max(1, int(escala * 2))
    texto = ocs.texto_para_opencv(texto)
    (_, th), _ = cv2.getTextSize(texto, cv2.FONT_HERSHEY_SIMPLEX, escala, grosor)
    yb = y1 + (y2 - y1 + th) // 2
    cv2.putText(img, texto, (15, yb), cv2.FONT_HERSHEY_SIMPLEX, escala, BLANCO, grosor)
    if derecha:
        e2 = escala * 0.65
        (tw, _), _ = cv2.getTextSize(derecha, cv2.FONT_HERSHEY_SIMPLEX, e2, 2)
        cv2.putText(img, derecha, (img.shape[1] - tw - 15, yb), cv2.FONT_HERSHEY_SIMPLEX, e2, BLANCO, 2)


def abrir_fuente(fuente):
    if isinstance(fuente, str) and fuente.isdigit():
        fuente = int(fuente)
    cap = cv2.VideoCapture(fuente)
    periodo = 0.0
    if isinstance(fuente, str):
        fps = cap.get(cv2.CAP_PROP_FPS)
        periodo = 1.0 / fps if fps and fps > 0 else 1.0 / 30
    else:
        cap.set(cv2.CAP_PROP_FOURCC, cv2.VideoWriter_fourcc(*"MJPG"))
        cap.set(cv2.CAP_PROP_FRAME_WIDTH, ANCHO_CAM)
        cap.set(cv2.CAP_PROP_FRAME_HEIGHT, ALTO_CAM)
        cap.set(cv2.CAP_PROP_FPS, 30)
        cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
    return cap, periodo


class GrabadorVideo:
    """
    Graba el video en un HILO aparte (la cámara nunca espera al disco):
      - archivos de MINUTOS_POR_ARCHIVO minutos: orienta_AAAAMMDD_HHMMSS.mp4
      - FPS_GRABACION cuadros por segundo y ESCALA_GRABACION del tamaño original
      - si el disco tiene menos de MIN_LIBRE_GB libres, borra las grabaciones más antiguas
      - si el programa corre con sudo, los archivos quedan a nombre del usuario (no de root)
    """

    def __init__(self, carpeta, ancho, alto):
        base = os.path.dirname(os.path.abspath(__file__))
        self.carpeta = carpeta if os.path.isabs(carpeta) else os.path.join(base, carpeta)
        os.makedirs(self.carpeta, exist_ok=True)
        self._a_usuario(self.carpeta)
        self.tam = (int(ancho * ESCALA_GRABACION) // 2 * 2, int(alto * ESCALA_GRABACION) // 2 * 2)
        self.q = queue.Queue(maxsize=10)
        self.t_sig = 0.0                 # hora en que toca el próximo cuadro del video
        self.descartados = 0
        self.archivos = []
        self.writer, self.ruta, self.t_fin = None, None, 0.0
        self.hilo = threading.Thread(target=self._bucle, daemon=True)
        self.hilo.start()

    @staticmethod
    def _a_usuario(ruta):
        """Con sudo los archivos serían de root: se devuelven al usuario que lanzó el programa."""
        uid, gid = os.environ.get("SUDO_UID"), os.environ.get("SUDO_GID")
        if uid and gid:
            try:
                os.chown(ruta, int(uid), int(gid))
            except OSError:
                pass

    def agregar(self, img, ahora):
        """
        Llamar en cada frame. Guarda exactamente FPS_GRABACION cuadros por segundo de reloj:
        si la cámara va más rápido se saltan cuadros; si va más lento, el cuadro se repite.
        Así el video dura lo mismo que la grabación real. Nunca bloquea.
        """
        periodo = 1.0 / FPS_GRABACION
        if self.t_sig == 0.0:
            self.t_sig = ahora
        if ahora < self.t_sig:
            return
        veces = 0
        while self.t_sig <= ahora and veces < 2 * FPS_GRABACION:   # máx. 2 s de cuadros repetidos
            self.t_sig += periodo
            veces += 1
        if self.t_sig <= ahora:                 # pausa larga (más de 2 s): se retoma desde ahora
            self.t_sig = ahora + periodo
        peq = cv2.resize(img, self.tam, interpolation=cv2.INTER_AREA)   # copia nueva
        # fecha y hora arriba a la izquierda, debajo de la franja de seguridad
        y = int(0.115 * self.tam[1])
        cv2.rectangle(peq, (4, y - 15), (178, y + 5), NEGRO, -1)
        cv2.putText(peq, time.strftime("%Y-%m-%d %H:%M:%S"), (8, y),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.5, BLANCO, 1, cv2.LINE_AA)
        try:
            self.q.put_nowait((peq, veces))
        except queue.Full:
            self.descartados += 1          # el disco va lento: se salta un cuadro, la cámara sigue

    def _liberar_espacio(self):
        """Borra las grabaciones más antiguas hasta tener MIN_LIBRE_GB libres. False si no alcanza."""
        while shutil.disk_usage(self.carpeta).free / 1e9 < MIN_LIBRE_GB:
            viejos = sorted(f for f in os.listdir(self.carpeta)
                            if f.startswith("orienta_") and os.path.join(self.carpeta, f) != self.ruta)
            if not viejos:
                return False
            os.remove(os.path.join(self.carpeta, viejos[0]))
            print(f"[REC] Poco espacio: se borró la grabación antigua {viejos[0]}")
        return True

    def _cerrar_archivo(self):
        if self.writer is not None:
            self.writer.release()
            self._a_usuario(self.ruta)
            print(f"[REC] Guardado: {self.ruta}")
            self.writer = None

    def _abrir_archivo(self):
        self._cerrar_archivo()
        if not self._liberar_espacio():
            print(f"[REC] Disco casi lleno (< {MIN_LIBRE_GB} GB): se deja de grabar.")
            return False
        nombre = time.strftime("orienta_%Y%m%d_%H%M%S")
        for ext, codec in ((".mp4", "mp4v"), (".avi", "MJPG")):   # MJPG por si falta el codec mp4
            ruta = os.path.join(self.carpeta, nombre + ext)
            w = cv2.VideoWriter(ruta, cv2.VideoWriter_fourcc(*codec), FPS_GRABACION, self.tam)
            if w.isOpened():
                self.writer, self.ruta = w, ruta
                self.t_fin = time.time() + MINUTOS_POR_ARCHIVO * 60
                self.archivos.append(ruta)
                print(f"[REC] Grabando en {ruta}")
                return True
        print("[REC] No se pudo crear el archivo de video: se deja de grabar.")
        return False

    def _bucle(self):
        grabando = True
        while True:
            item = self.q.get()
            if item is None:
                break
            img, veces = item
            if not grabando:
                continue
            if self.writer is None or time.time() >= self.t_fin:
                grabando = self._abrir_archivo()
                if not grabando:
                    continue
            for _ in range(veces):
                self.writer.write(img)
        self._cerrar_archivo()

    def cerrar(self):
        self.q.put(None)
        self.hilo.join(timeout=5)
        if self.descartados:
            print(f"[REC] Se saltaron {self.descartados} cuadros porque el disco iba lento.")


def main():
    cap, periodo = abrir_fuente(FUENTE)
    ok, frame = cap.read()
    if not ok:
        print(f"[ERROR] No se pudo abrir la fuente '{FUENTE}'. Si es la cámara, prueba con 1 o 2.")
        cap.release()
        return
    forma = frame.shape
    height, width = forma[:2]
    print(f"[INFO] Resolución: {width}x{height}")

    puntos = []
    if os.path.isfile(MAPA):
        puntos = mapa.cargar_puntos(MAPA)
        n_emb = sum(1 for p in puntos if p.embarque)
        print(f"[MAPA] {len(puntos)} puntos cargados de {MAPA} ({n_emb} embarques)")
        n_alias = mapa.cargar_alias(puntos, ALIAS)
        if n_alias:
            print(f"[MAPA] {n_alias} alias cargados de {ALIAS}")
        for a in mapa.avisos_duplicados(puntos):
            print(f"[MAPA] Aviso: embarque repetido en varios centros: {a} -> usa CENTRO")
    else:
        print(f"[MAPA] No se encontró {MAPA}: no se buscarán puntos del mapa.")
    centro = CENTRO

    # ---------- memoria compartida para el frame + procesos ----------
    shm = shared_memory.SharedMemory(create=True, size=frame.nbytes)
    buf = np.ndarray(forma, dtype=np.uint8, buffer=shm.buf)
    buf[:] = frame

    ctx = mp.get_context("spawn")
    lock = ctx.Lock()
    id_frame = ctx.Value("q", 0, lock=False)
    t_frame = ctx.Value("d", time.time(), lock=False)
    parar, ocr_libre = ctx.Event(), ctx.Event()
    q_det, q_res = ctx.Queue(), ctx.Queue()
    q_ocr = ctx.Queue(maxsize=1)
    modo_v = ctx.Value("i", CODIGO_MODO[MODO_SIN_APP], lock=False)   # lo fija la app (MODO:)
    forzar_v = ctx.Value("d", 0.0, lock=False)                        # ventana de LEER

    p_yolo = ctx.Process(target=proceso_yolo, daemon=True,
                         args=(shm.name, forma, lock, id_frame, t_frame, parar, q_det, q_ocr, ocr_libre,
                               modo_v, forzar_v))
    p_ocr = ctx.Process(target=proceso_ocr, daemon=True, args=(q_ocr, q_res, ocr_libre, parar))
    print("[INFO] Iniciando procesos YOLO y OCR (tardan unos segundos en cargar)...")
    p_yolo.start()
    p_ocr.start()
    print(f"[INFO] {fijar_nucleos(NUCLEOS_CAMARA, 'Cámara/pantalla')}")
    cv2.setNumThreads(1)

    ble = None
    if USAR_BLE:
        try:
            import puente_ble
            puente_ble.MENSAJES_ANTERIORES = MENSAJES_ANTERIORES
            puente_ble.iniciar()          # hilo aparte; si falla, la visión sigue igual
            ble = puente_ble
        except Exception as e:
            print(f"[BLE] Sin Bluetooth ({e}). Instala con: pip install bless")

    esperar = ESPERAR_APP and ble is not None and ble.activo()
    if esperar:
        print("[BLE] Esperando que la app ORIENTA se conecte... (la detección está en PAUSA)")
    elif ESPERAR_APP:
        print("[BLE] Bluetooth no disponible: se detecta SIN esperar a la app.")

    poli_roi = poligono_roi(width, height)
    escala = max(0.6, width / 1280 * 0.9)
    alto_franja = int(50 * escala / 0.9)

    grabador = None
    if GRABAR_SIEMPRE:
        try:
            grabador = GrabadorVideo(CARPETA_GRABACIONES, width, height)
        except Exception as e:
            print(f"[REC] No se pudo iniciar la grabación ({e}); el programa sigue sin grabar.")

    pedir_anuncio = threading.Event()
    threading.Thread(target=escuchar_terminal, args=(pedir_anuncio,), daemon=True).start()
    if MOSTRAR_VENTANA:
        cv2.namedWindow(NOMBRE_VENTANA, cv2.WINDOW_NORMAL)
        cv2.resizeWindow(NOMBRE_VENTANA, 960, 540)
        print("[INFO] Anunciar letrero: L (ventana) o Enter (terminal) | Salir: Q o ESC")
    else:
        print("[INFO] Sin pantalla. Anunciar letrero: Enter | Salir: Ctrl+C")

    ocr = EstadoOCR()
    filtro = FiltroCamino()
    rutas_actuales, t_rutas = "", 0.0   # rutas leídas en los círculos (texto "5 8 9")
    punto, t_punto = None, 0.0          # punto del mapa reconocido (mapa_puntos.Punto)
    det, t_det = None, 0.0
    ms_yolo = latencia = None
    llegadas = deque()                  # horas de llegada de detecciones (para det/s)
    estado_anterior = None
    fps_cam, t_prev = 0.0, time.time()
    t_stats = time.time()

    modo, modo_teclado = MODO_SIN_APP, None   # modo_teclado: teclas 1-4 (prueba sin celular)
    app_conectada = False
    objetivo_id, objetivo_punto = "", None
    leer_pendiente, leer_hasta, leer_mejor = False, 0.0, None
    print(f"[MODO] Inicio: {modo} (hasta que la app mande MODO)")

    try:
        while True:
            t_inicio = time.time()
            ok, frame = cap.read()
            if not ok:
                print("[INFO] Fin del video o se perdió la señal de la cámara.")
                break
            if frame.shape != forma:
                frame = cv2.resize(frame, (width, height))

            # 1) publicar el frame para YOLO (copia ~1-2 ms)
            with lock:
                buf[:] = frame
                id_frame.value += 1
                t_frame.value = t_inicio

            # 2) recoger resultados que hayan llegado (sin esperar)
            det_nueva = False
            while True:
                try:
                    tipo, dato = q_det.get_nowait()
                except queue.Empty:
                    break
                if tipo == "listo":
                    print(f"[YOLO] Listo ({dato})")
                elif tipo == "error":
                    print(f"[YOLO] {dato}")
                else:
                    ahora = time.time()
                    det, t_det = dato, ahora
                    det_nueva = True
                    llegadas.append(ahora)
                    ms_yolo = dato["ms"] if ms_yolo is None else 0.8 * ms_yolo + 0.2 * dato["ms"]
                    lat = (ahora - dato["t_captura"]) * 1000
                    latencia = lat if latencia is None else 0.8 * latencia + 0.2 * lat
            ahora = time.time()

            # 3) MODO y OBJETIVO pedidos por la app (v2.0) + pausa sin app (ESPERAR_APP)
            if esperar:
                con = ble.conectado()
                if con and not app_conectada:
                    print("[BLE] App conectada: empieza la detección.")
                elif not con and app_conectada:
                    print("[BLE] App desconectada: detección en PAUSA hasta que vuelva a conectarse.")
                    filtro = FiltroCamino()
                    det, det_nueva, punto, rutas_actuales = None, False, None, ""
                    ocr.ultimo, leer_pendiente, leer_mejor = None, False, None
                app_conectada = con
            if ble and ble.app_controla() and (app_conectada or not esperar):
                modo_teclado = None                         # la app manda sobre las teclas
            if modo_teclado:
                nuevo = modo_teclado
            elif esperar and not app_conectada:
                nuevo = "reposo"                            # sin app: pausa total
            else:
                nuevo = ble.modo_actual(MODO_SIN_APP) if ble else MODO_SIN_APP
            if nuevo != modo:
                print(f"[MODO] {modo} -> {nuevo}")
                modo = nuevo
                modo_v.value = CODIGO_MODO[modo]
                if modo == "reposo":                         # al volver, el camino se re-confirma
                    filtro = FiltroCamino()
                    det, det_nueva = None, False
                if ble:
                    ble.reiniciar_estados(camino=modo == "reposo")
            if ble:
                obj = ble.objetivo()
                if obj != objetivo_id:
                    objetivo_id = obj
                    objetivo_punto = next((p for p in puntos if p.id == obj), None)
                    if objetivo_punto is not None:
                        centro = objetivo_punto.centro_id   # buscar solo en esa estación
                        print(f"[MAPA] Objetivo: '{objetivo_punto.nombre}' ({objetivo_punto.centro})")
                    elif obj:
                        print(f"[MAPA] Aviso: el objetivo {obj} no está en {MAPA} (¿mapa distinto al de la app?)")
                c = ble.orden_con_prefijo("CENTRO:")
                if c is not None:
                    centro = None if c.upper() in ("", "TODOS", "NINGUNO") else c
                    print(f"[MAPA] Centro fijado por la app: {centro or 'todos'}")

            # 4) lecturas nuevas del OCR -> punto del mapa -> app
            nuevas = ocr.actualizar(q_res)
            if modo == "reposo" and not leer_pendiente:     # en pausa: se descarta lo que llegue tarde
                nuevas = []
            for lec in nuevas:
                dir_letrero, tam_letrero = "frente", None
                if det is not None and det["letrero"] is not None:
                    l = det["letrero"]
                    dir_letrero = direccion(l[0], l[2], width)
                    tam_letrero = round((l[2] - l[0]) / width, 2)   # más grande = más cerca
                if lec["rutas"] and lec["rutas_confiables"]:
                    rutas_actuales, t_rutas = texto_rutas(lec), ahora
                texto_ok = lec["confiable"] or not SOLO_CONFIABLE
                rutas_ok = lec["rutas_confiables"] and len(lec["rutas"]) >= 2
                p_lec = None
                if puntos and (texto_ok or rutas_ok):
                    r = mapa.buscar_punto(lec["texto"] if texto_ok else "", puntos, centro,
                                          UMBRAL_PUNTO, rutas=lec["rutas"] if lec["rutas_confiables"] else None)
                    if r:
                        p_lec = r[0]
                        if punto is None or r[0].id != punto.id:
                            print(f"[MAPA] Punto reconocido: '{r[0].nombre}' ({r[0].centro})"
                                  f"  <- lectura '{lec['texto']}' rutas [{texto_rutas(lec)}]")
                        punto, t_punto = r[0], ahora
                if not (ble and lec["texto"]):
                    continue
                extra = dict(datos_punto(p_lec, objetivo_id, objetivo_punto),
                             rutas=texto_rutas(lec) if lec["rutas_confiables"] else None, tam=tam_letrero)
                if leer_pendiente:                          # respuesta a LEER
                    if lec["confiable"]:                    # confiable: se responde ya
                        leer_pendiente, leer_mejor = False, None
                        ble.publicar_letrero(lec["texto"], lec["confiable"], dir_letrero,
                                             pedido_por_app=True, **extra)
                    else:                                   # "posible": se guarda por si no llega otra
                        leer_mejor = (lec["texto"], dir_letrero, extra)
                elif modo in MODOS_OCR_AUTO and (lec["confiable"] or not SOLO_CONFIABLE_AUTO):
                    ble.publicar_letrero(lec["texto"], lec["confiable"], dir_letrero, **extra)
            if punto is not None and ahora - t_punto > PUNTO_VIGENTE_S:
                punto = None
            if rutas_actuales and ahora - t_rutas > PUNTO_VIGENTE_S:
                rutas_actuales = ""

            # camino: confirmación por tiempo (una persona que solo cruza no cuenta)
            if det_nueva:
                cambio = filtro.actualizar(det["t_captura"], bool(det["causas"]), det["causas"])
                if cambio is True:
                    print(f"[SEGURIDAD] CAMINO OBSTRUIDO (confirmado tras {TIEMPO_OBSTRUIDO_S:.1f} s): "
                          f"{', '.join(filtro.causas)}")
                elif cambio is False:
                    print("[SEGURIDAD] CAMINO LIBRE")

            # 5) Bluetooth: qué se manda según el modo
            if ble:
                if det_nueva:
                    ble.publicar_personal(det["personal"])   # solo historial (responde a PERSONAL)
                    if modo in MODOS_SEGURIDAD:              # en reposo (bus) no hay avisos de camino
                        if filtro.estado is not None:
                            ble.publicar_camino(filtro.estado, filtro.causas, filtrado=True)
                        ble.publicar_podotactil(det["podo_estado"], det["podo_dir"],
                                                avisar_libre=modo in MODOS_OCR_AUTO)
                    ble.publicar_estado(punto.nombre if punto else "", punto.id if punto else "",
                                        rutas_actuales)       # no hace nada si ENVIAR_ESTADO = False
                if ble.pedido("LEER"):
                    u = ocr.ultimo
                    vigente = (u is not None and u["texto"] and modo in MODOS_OCR_AUTO
                               and ahora - u["t"] <= RESULTADO_VIGENTE)
                    if vigente:                              # el OCR ya estaba leyendo: responder ya
                        p_u = punto if punto is not None and ahora - t_punto <= RESULTADO_VIGENTE else None
                        l = det["letrero"] if det is not None else None
                        ble.publicar_letrero(u["texto"], u["confiable"],
                                             direccion(l[0], l[2], width) if l is not None else "frente",
                                             pedido_por_app=True, tam=round((l[2] - l[0]) / width, 2) if l is not None else None,
                                             **datos_punto(p_u, objetivo_id, objetivo_punto))
                    else:                                    # encender YOLO + OCR unos segundos
                        leer_pendiente, leer_hasta, leer_mejor = True, ahora + LEER_VENTANA_S, None
                        forzar_v.value = leer_hasta
                        print(f"[LEER] La app pidió leer: OCR encendido {LEER_VENTANA_S:.0f} s")
                if leer_pendiente and ahora > leer_hasta:
                    leer_pendiente = False
                    if leer_mejor is not None:              # no hubo confiable: lo mejor que haya
                        texto_m, dir_m, extra_m = leer_mejor
                        ble.publicar_letrero(texto_m, False, dir_m, pedido_por_app=True, **extra_m)
                        print("[LEER] Solo hubo lecturas 'posibles': se manda la última")
                    else:
                        ble.publicar_letrero("", False, pedido_por_app=True)
                        print("[LEER] No se leyó ningún letrero a tiempo")
                    leer_mejor = None

            while llegadas and ahora - llegadas[0] > 2.0:
                llegadas.popleft()
            det_s = len(llegadas) / 2.0

            # 5) estado de seguridad en pantalla (el CONFIRMADO, más el aviso de "confirmando")
            prog = filtro.progreso(ahora)
            if esperar and not app_conectada and not modo_teclado:
                texto_seg, color_seg = "ESPERANDO CONEXION CON LA APP ORIENTA...", GRIS_OSCURO
            elif modo == "reposo":
                texto_seg, color_seg = "REPOSO (YOLO y OCR en pausa)", GRIS_OSCURO
            elif det is None or filtro.estado is None and prog is None:
                texto_seg, color_seg = "INICIANDO DETECCION...", GRIS_OSCURO
            elif ahora - t_det > MAX_EDAD_DETECCION:
                texto_seg, color_seg = "SIN DETECCION RECIENTE", GRIS_OSCURO
            elif filtro.estado:
                texto_seg, color_seg = "CAMINO OBSTRUIDO: " + ", ".join(filtro.causas), ROJO
            elif prog is not None:
                texto_seg, color_seg = (f"OBSTACULO EN LA ROI... confirmando "
                                        f"{min(prog, TIEMPO_OBSTRUIDO_S):.1f}/{TIEMPO_OBSTRUIDO_S:.1f} s"), NARANJA
            else:
                texto_seg, color_seg = "CAMINO LIBRE", VERDE
            if texto_seg != estado_anterior and color_seg == GRIS_OSCURO:
                print(f"[SEGURIDAD] {texto_seg}")
            estado_anterior = texto_seg

            if pedir_anuncio.is_set():
                pedir_anuncio.clear()
                anunciar(ocr, punto)

            # 6) FPS de cámara y estadísticas
            fps_cam = 0.9 * fps_cam + 0.1 * (1.0 / max(ahora - t_prev, 1e-6))
            t_prev = ahora
            if INTERVALO_ESTADISTICAS and ahora - t_stats >= INTERVALO_ESTADISTICAS:
                t_stats = ahora
                extra = f" | YOLO {ms_yolo:.0f} ms | latencia {latencia:.0f} ms" if ms_yolo else ""
                print(f"[STATS] cámara {fps_cam:.1f} FPS | detección {det_s:.1f}/s{extra}")

            # 7) dibujar las últimas cajas sobre el frame ACTUAL y mostrar
            if grabador is not None and not GRABAR_ANOTADO:
                grabador.agregar(frame, ahora)          # imagen limpia, antes de dibujar encima
            if MOSTRAR_VENTANA or (grabador is not None and GRABAR_ANOTADO):
                vista = frame
                if det is not None:
                    for x1, y1, x2, y2, nombre, conf, tipo, invade in det["cajas"]:
                        etiqueta = f"{NOMBRES_ES.get(nombre, nombre)} {conf:.2f}"
                        if tipo == "obst":
                            color = ROJO if invade else AMBAR
                            cv2.rectangle(vista, (x1, y1), (x2, y2), color, 2)
                            texto_con_fondo(vista, etiqueta, x1, y1 - 4, color, escala * 0.6, BLANCO)
                        elif tipo == "letrero":
                            seguido = det["letrero"] is not None and (x1, y1, x2, y2) == tuple(det["letrero"])
                            cv2.rectangle(vista, (x1, y1), (x2, y2), AMBAR, 4 if seguido else 2)
                            texto_con_fondo(vista, ("leyendo " if seguido else "letrero ") + f"{conf:.2f}",
                                            x1, y1 - 4, AMBAR, escala * 0.6)
                        else:
                            cv2.rectangle(vista, (x1, y1), (x2, y2), GRIS, 1)
                            texto_con_fondo(vista, etiqueta, x1, y1 - 4, GRIS, escala * 0.6)

                cv2.polylines(vista, [poli_roi], True,
                              color_seg if color_seg != GRIS_OSCURO else GRIS, 2)
                franja(vista, 0, alto_franja, color_seg, texto_seg, escala,
                       f"{modo.upper()} | Cam {fps_cam:.0f} FPS | Det {det_s:.1f}/s")

                u = ocr.ultimo
                ms_ocr = f"OCR {ocr.dur_media:.1f} s" if ocr.dur_media else ""
                if not ocr.listo:
                    franja(vista, height - alto_franja, height, GRIS_OSCURO, "Cargando OCR...", escala)
                elif u and ahora - u["t"] <= RESULTADO_VIGENTE:
                    franja(vista, height - alto_franja, height, VERDE if u["confiable"] else NARANJA,
                           f"LETRERO: {u['texto'] or '-'}"
                           + (f"  RUTAS: {texto_rutas(u)}" if u.get("rutas") else "")
                           + f"  ({estado_de(u)} {u['votos']}/{u['total']})",
                           escala, f"L = anunciar  {ms_ocr}")
                elif det is not None and det["letrero"] is not None:
                    franja(vista, height - alto_franja, height, GRIS_OSCURO,
                           "Buscando texto en el letrero...", escala, ms_ocr)

                if punto is not None:
                    y2 = height - alto_franja
                    franja(vista, y2 - int(alto_franja * 0.8), y2, (140, 90, 30),
                           f"PUNTO DEL MAPA: {punto.nombre}", escala * 0.85,
                           "BLE" if ble and ble.activo() else "sin BLE")

                if grabador is not None and GRABAR_ANOTADO:
                    grabador.agregar(vista, ahora)
                if MOSTRAR_VENTANA:
                    if grabador is not None:            # indicador en pantalla (no sale en el video)
                        cv2.circle(vista, (width - 30, alto_franja + 25), 9, (0, 0, 255), -1)
                        cv2.putText(vista, "REC", (width - 80, alto_franja + 32),
                                    cv2.FONT_HERSHEY_SIMPLEX, 0.6, (0, 0, 255), 2)
                    cv2.imshow(NOMBRE_VENTANA, vista)
                    tecla = cv2.waitKey(1) & 0xFF
                    if tecla in (ord("q"), ord("Q"), 27):
                        print("[INFO] Cerrando...")
                        break
                    if tecla in (ord("l"), ord("L"), 13):
                        anunciar(ocr, punto)
                    if tecla in (ord("1"), ord("2"), ord("3"), ord("4")) and not app_conectada:
                        modo_teclado = ("reposo", "camino", "estacion", "anden")[tecla - ord("1")]

            if periodo:                     # un video se reproduce a su velocidad real
                time.sleep(max(0.0, periodo - (time.time() - t_inicio)))

    except KeyboardInterrupt:
        print("\n[INFO] Ctrl+C detectado. Cerrando...")
    finally:
        parar.set()
        if ble:
            ble.detener()
        try:
            q_ocr.put_nowait(None)
        except Exception:
            pass
        for p in (p_yolo, p_ocr):
            p.join(timeout=3)
            if p.is_alive():
                p.terminate()
        cap.release()
        if grabador is not None:
            grabador.cerrar()
        if MOSTRAR_VENTANA:
            cv2.destroyAllWindows()
        shm.close()
        shm.unlink()
        print("[INFO] Programa finalizado.")


if __name__ == "__main__":
    main()
