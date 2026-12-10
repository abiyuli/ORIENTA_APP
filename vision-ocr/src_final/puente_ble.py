#!/usr/bin/env python3
"""
puente_ble.py (v2.1) — une la visión de ORIENTA (YOLO + OCR) con la app por BLE.

El Raspberry se ANUNCIA como "ORIENTA-PI" (servicio Nordic UART) y la app se conecta.
El servidor BLE corre en un hilo aparte, así el bucle de visión no se frena.

v2.1 (= v2.0 + cambios del equipo de visión en la Pi): conectado() y vigilancia de la
desconexión (BlueZ). Con ESPERAR_APP el script no detecta nada hasta que la app salude.

NOVEDAD v2.0 — la APP MANDA (arquitectura B):
  La app sabe en qué parte del viaje está la persona y le dice al Pi QUÉ procesar.
  El Pi decide CÓMO (núcleos, YOLO, OCR) y solo manda lo que ese modo necesita.

  Modos (orden "MODO:<x>"):
    reposo    sin YOLO ni OCR (en el bus / fuera de la navegación). Solo latido.
    camino    YOLO: obstáculos + podotáctil obstruida. OCR apagado (solo con LEER).
    estacion  YOLO + OCR automático de letreros, comparado con el OBJETIVO.
    anden     igual que estacion + la podotáctil libre se avisa (= borde del andén).

  Seguridad: si la app ya mandó un MODO y después pasan SIN_ORDENES_S sin ninguna
  orden (la app reenvía el modo cada 10 s y con cada latido), el Pi pasa solo a "reposo".
  Si la app nunca mandó MODO (prueba del equipo de visión sin celular), el script
  usa su MODO_SIN_APP (por defecto "estacion" = todo encendido, como antes).

Órdenes app -> Pi (texto):
  "HOLA"               al conectar -> "ORIENTA_READY:v2.0" + camino + modo actual
  "MODO:<modo>"        reposo | camino | estacion | anden  (se reenvía cada 10 s)
  "OBJETIVO:<pt_id>"   embarque de destino (id de aura_mapas.json); "OBJETIVO:NINGUNO" lo borra
  "LEER"               leer el letrero a la vista (en cualquier modo; enciende el OCR unos s)
  "PERSONAL"           ¿hay personal de la ATU a la vista? (responde siempre)
  "ESTADO"             reenvía camino + modo
  "CENTRO:<id>"        limita la búsqueda de puntos a ese centro ("CENTRO:TODOS" = todos)

Mensajes Pi -> app (JSON, < 240 bytes):
  {"t":"modo","modo":"estacion","objetivo":"pt_64ba9932fc92"}          al cambiar / ESTADO
  {"t":"camino","estado":"obstruido","causas":["persona"]}             {"t":"camino","estado":"libre"}
  {"t":"letrero","texto":"Embarque Norte 1","confiable":true,"dir":"izq","tam":0.31,
   "punto":"pt_64ba9932fc92","nombre":"Embarque Norte 1 (Línea A)","rutas":"A","coincide":true}
      tam: ancho del letrero en la imagen (0-1); la app corrige la posición solo si es cercano
      punto/nombre/rutas/coincide solo si el letrero se reconoció como un punto del mapa
  {"t":"letrero","texto":""}                    LEER y no se leyó nada
  {"t":"personal","dir":"der"}   {"t":"personal","visible":false}     (solo como respuesta a PERSONAL)
  {"t":"podotactil","estado":"obstruido"|"libre","dir":"frente"}
  "HB:<n>:ts=<ms>" cada 3 s (sigue vivo)

  El mensaje "estado" de v1.2 (punto + camino, cada 1 s) queda APAGADO
  (ENVIAR_ESTADO = False): el punto viaja dentro de "letrero" y solo cuando cambia.

Requisitos (en el mismo entorno donde corre YOLO):  pip install bless
Ejecutar con sudo -E (BLE necesita permisos):  sudo -E <python-del-venv> orienta_vision_ble.py
Contrato completo: vision-ocr/CONTRATO_BLE.md (cambiar a la vez este archivo y
orienta-app/src/services/vision/*.js).
"""

import asyncio
import json
import logging
import threading
import time
from collections import deque

from bless import (
    BlessServer,
    BlessGATTCharacteristic,
    GATTCharacteristicProperties,
    GATTAttributePermissions,
)

NUS_SVC = "6E400001-B5A3-F393-E0A9-E50E24DCCA9E"
NUS_RX = "6E400002-B5A3-F393-E0A9-E50E24DCCA9E"  # app -> Pi (write)
NUS_TX = "6E400003-B5A3-F393-E0A9-E50E24DCCA9E"  # Pi -> app (notify)
NOMBRE = "ORIENTA-PI"
VERSION = "v2.1"

MODOS = ("reposo", "camino", "estacion", "anden")
SIN_ORDENES_S = 45.0         # sin órdenes de la app este tiempo -> reposo (solo si la app ya mandó MODO).
                             # La app reenvía el modo cada 10 s y con cada latido recibido.

# Filtros (frames seguidos para cambiar de estado / segundos sin repetir)
FRAMES_CAMBIO_CAMINO = 3     # solo si publicar_camino(..., filtrado=False)
FRAMES_PERSONAL = 3          # personal ATU visto en 3 de las últimas 5 detecciones
REPETIR_PERSONAL_S = 15.0
REPETIR_LETRERO_S = 20.0     # el mismo letrero no se repite antes de esto (salvo LEER)
FRAMES_PODOTACTIL = 4
LATIDO_S = 3.0
MAX_TEXTO = 70               # caracteres del texto del letrero (el mensaje debe caber en un paquete BLE)
MAX_NOMBRE = 40

MENSAJES_ANTERIORES = True   # camino / letrero / podotactil (los usa la app)
PERSONAL_AUTOMATICO = False  # False = el personal ATU solo se informa si la app pregunta (caso desvío)
ENVIAR_ESTADO = False        # mensaje "estado" de v1.2 (punto + camino cada 1 s). La app no lo usa.
ESTADO_PERIODO_S = 1.0
IMPRIMIR_CAMBIOS = True

log = logging.getLogger("puente-ble")

_srv = None
_loop = None
_hilo = None
_listo = threading.Event()
_ordenes = deque(maxlen=20)
_lock = threading.Lock()
_saludado = False
_conectado = threading.Event()   # la app saludó (HOLA) y sigue conectada
_vio_suscripcion = False         # BlueZ informó al menos una vez que la app está suscrita

# Control desde la app
_modo = None                 # None = la app todavía no mandó MODO
_objetivo = ""
_t_ultima_orden = 0.0


# ───────────────────────────── utilidades ─────────────────────────────
def direccion(x1, x2, ancho):
    """Tercio de la imagen donde está el centro de la caja (cámara al cuello, mirando al frente)."""
    c = (x1 + x2) / 2 / max(ancho, 1)
    return "izq" if c < 0.33 else "der" if c > 0.66 else "frente"


def activo():
    """El servidor BLE está anunciándose."""
    return _listo.is_set()


def conectado():
    """True cuando la app se conectó y mandó su primer mensaje (HOLA); False si se desconectó."""
    return _conectado.is_set()


def _enviar_ahora(texto):
    car = _srv.get_characteristic(NUS_TX) if _srv else None
    if car is None:
        return
    car.value = bytearray(texto.encode("utf-8"))
    _srv.update_value(NUS_SVC, NUS_TX)
    log.info("  -> app  %s", texto)


def enviar(texto):
    """Seguro desde cualquier hilo (el de visión o el de BLE)."""
    if _loop is None or not _listo.is_set():
        return
    _loop.call_soon_threadsafe(_enviar_ahora, texto)


def enviar_json(d):
    texto = json.dumps(d, ensure_ascii=False, separators=(",", ":"))
    enviar(texto)
    return texto


def pedido(orden):
    """True (una vez) si la app pidió esta orden desde la última consulta."""
    with _lock:
        if orden in _ordenes:
            _ordenes.remove(orden)
            return True
    return False


def orden_con_prefijo(prefijo):
    """Para órdenes con dato ("CENTRO:ct_123"): devuelve lo que sigue al prefijo, o None."""
    prefijo = prefijo.upper()
    with _lock:
        for o in list(_ordenes):
            if o.upper().startswith(prefijo):
                _ordenes.remove(o)
                return o[len(prefijo):].strip()
    return None


# ───────────────────────────── modo (control desde la app) ─────────────────────────────
def _mensaje_modo(modo):
    return {"t": "modo", "modo": modo, "objetivo": _objetivo}


def modo_actual(defecto="estacion"):
    """
    Modo que debe usar el script de visión AHORA.
      - la app nunca mandó MODO -> 'defecto' (prueba sin celular: todo como antes)
      - la app lo mandó pero calla hace SIN_ORDENES_S -> 'reposo' (ahorra batería)
    """
    global _modo
    with _lock:
        if _modo is None:
            return defecto
        if _modo != "reposo" and time.time() - _t_ultima_orden > SIN_ORDENES_S:
            _modo = "reposo"
            print(f"[BLE] Sin órdenes de la app en {SIN_ORDENES_S:.0f} s -> modo reposo")
        return _modo


def objetivo():
    """id del embarque de destino que mandó la app ('' si ninguno)."""
    with _lock:
        return _objetivo


def app_controla():
    """True si la app ya tomó el control con un MODO."""
    with _lock:
        return _modo is not None


# ───────────────────────────── publicadores ─────────────────────────────
class _Camino:
    def __init__(self):
        self.estado = None        # None (aún nada) | True obstruido | False libre
        self.candidato = None
        self.cuenta = 0
        self.causas = []

    def frame(self, obstruido, causas, filtrado=False):
        self.causas = sorted(causas)
        if filtrado:                       # el script ya confirmó el estado (por tiempo)
            if obstruido != self.estado:
                self.estado = obstruido
                if MENSAJES_ANTERIORES:
                    self.enviar()
            return
        if obstruido == self.estado:
            self.candidato, self.cuenta = None, 0
            return
        if obstruido == self.candidato:
            self.cuenta += 1
        else:
            self.candidato, self.cuenta = obstruido, 1
        if self.cuenta >= FRAMES_CAMBIO_CAMINO:
            self.estado, self.candidato, self.cuenta = obstruido, None, 0
            if MENSAJES_ANTERIORES:
                self.enviar()

    def enviar(self):
        if self.estado is None:
            return
        if self.estado:
            enviar_json({"t": "camino", "estado": "obstruido", "causas": self.causas})
        else:
            enviar_json({"t": "camino", "estado": "libre"})


class _Estado:
    """Mensaje combinado de v1.2 (punto + camino). Apagado por defecto (ENVIAR_ESTADO)."""

    def __init__(self):
        self.lock = threading.Lock()
        self.punto, self.id, self.rutas = "", "", ""
        self.t_envio = -1e9
        self.n = 0
        self.ultimo_enviado = None

    def actualizar(self, punto, punto_id, rutas="", forzar=False):
        with self.lock:
            self.punto, self.id, self.rutas = punto or "", punto_id or "", rutas or ""
        if not ENVIAR_ESTADO or _camino.estado is None:
            return
        clave = (self.punto, self.id, self.rutas, bool(_camino.estado))
        if forzar or clave != self.ultimo_enviado or time.time() - self.t_envio >= ESTADO_PERIODO_S:
            self.enviar(cambio=clave != self.ultimo_enviado)

    def enviar(self, cambio=False):
        if not ENVIAR_ESTADO or _camino.estado is None:
            return
        with self.lock:
            self.n += 1
            self.t_envio = time.time()
            d = {"t": "estado", "punto": self.punto[:80], "id": self.id, "rutas": self.rutas[:20],
                 "obstruido": 1 if _camino.estado else 0, "n": self.n}
            self.ultimo_enviado = (self.punto, self.id, self.rutas, bool(_camino.estado))
        texto = enviar_json(d)
        if IMPRIMIR_CAMBIOS and cambio:
            print(f"[BLE] -> {texto}" + ("" if activo() else "   (Bluetooth no activo: no se envió)"))


class _Personal:
    def __init__(self):
        self.vistos = deque(maxlen=5)
        self.dir = None
        self.t_envio = -1e9

    def frame(self, dir_):
        self.vistos.append(dir_)
        if dir_:
            self.dir = dir_
        visto = sum(1 for d in self.vistos if d) >= FRAMES_PERSONAL
        if PERSONAL_AUTOMATICO and visto and time.time() - self.t_envio > REPETIR_PERSONAL_S:
            self.t_envio = time.time()
            enviar_json({"t": "personal", "dir": self.dir})

    def responder(self):
        if sum(1 for d in self.vistos if d) >= FRAMES_PERSONAL:
            self.t_envio = time.time()
            enviar_json({"t": "personal", "dir": self.dir})
        else:
            enviar_json({"t": "personal", "visible": False})

    def reiniciar(self):
        self.vistos.clear()


class _Podotactil:
    def __init__(self):
        self.estado = None
        self.candidato = None
        self.cuenta = 0
        self.dir = "frente"

    def frame(self, estado, dir_, avisar_libre=True):
        if dir_:
            self.dir = dir_
        if estado == self.estado:
            self.candidato, self.cuenta = None, 0
            return
        if estado == self.candidato:
            self.cuenta += 1
        else:
            self.candidato, self.cuenta = estado, 1
        if self.cuenta >= FRAMES_PODOTACTIL:
            self.estado, self.candidato, self.cuenta = estado, None, 0
            # al dejar de verla no se avisa; la libre solo si el modo lo pide
            if estado and MENSAJES_ANTERIORES and (estado != "libre" or avisar_libre):
                enviar_json({"t": "podotactil", "estado": estado, "dir": self.dir})

    def reiniciar(self):
        self.estado, self.candidato, self.cuenta = None, None, 0


_camino = _Camino()
_estado = _Estado()
_personal = _Personal()
_podo = _Podotactil()
_ultimo_letrero = {"clave": None, "t": -1e9}


def publicar_camino(obstruido, causas=(), filtrado=False):
    """filtrado=True: 'obstruido' ya viene confirmado (p. ej. por tiempo) y se usa tal cual."""
    _camino.frame(bool(obstruido), list(causas), filtrado)


def publicar_estado(punto, punto_id="", rutas="", forzar=False):
    """Mensaje 'estado' de v1.2. No hace nada si ENVIAR_ESTADO = False."""
    _estado.actualizar(punto, punto_id, rutas, forzar)


def publicar_personal(dir_):
    """dir_ = 'izq'|'frente'|'der' si se ve personal ATU en esta detección, si no None.
    Solo guarda el historial (para responder a PERSONAL) salvo PERSONAL_AUTOMATICO."""
    _personal.frame(dir_)


def publicar_podotactil(estado, dir_=None, avisar_libre=True):
    """estado = 'libre'|'obstruido' (la que se vea más grande) o None."""
    _podo.frame(estado, dir_, avisar_libre)


def _norm(t):
    import unicodedata
    t = unicodedata.normalize("NFKD", (t or "").upper())
    return " ".join("".join(c for c in t if c.isalnum() or c == " ").split())


def _es_parte_de(nuevo, previo):
    """True si 'nuevo' son las primeras palabras de 'previo' (una lectura incompleta)."""
    a, b = _norm(nuevo).split(), _norm(previo).split()
    return 0 < len(a) < len(b) and b[:len(a)] == a


def publicar_letrero(texto, confiable, dir_="frente", pedido_por_app=False,
                     punto=None, nombre=None, rutas=None, coincide=None, tam=None):
    """
    punto/nombre: id y nombre EXACTO del punto de aura_mapas.json (si se reconoció).
    rutas: "5 8 9" (si se leyeron con confianza). coincide: True/False si hay OBJETIVO.
    tam: ancho de la caja del letrero / ancho de la imagen (0-1): más grande = más cerca.
    """
    if not pedido_por_app and not MENSAJES_ANTERIORES:
        return
    if not texto:
        if pedido_por_app:
            enviar_json({"t": "letrero", "texto": ""})
        return
    clave = (texto, punto)
    if not pedido_por_app and time.time() - _ultimo_letrero["t"] < REPETIR_LETRERO_S:
        if clave == _ultimo_letrero["clave"]:
            return
        # "Embarque Norte" justo después de "Embarque Norte 1": es el mismo letrero leído
        # a medias, no se vuelve a hablar.
        previo = (_ultimo_letrero["clave"] or ("",))[0]
        if not punto and _es_parte_de(texto, previo):
            return
    _ultimo_letrero.update(clave=clave, t=time.time())
    d = {"t": "letrero", "texto": texto[:MAX_TEXTO], "confiable": bool(confiable), "dir": dir_}
    if punto:
        d["punto"] = punto
        d["nombre"] = (nombre or "")[:MAX_NOMBRE]
        if coincide is not None:
            d["coincide"] = bool(coincide)
    if rutas:
        d["rutas"] = rutas[:20]
    if tam is not None:
        d["tam"] = round(float(tam), 2)
    texto_json = enviar_json(d)
    if IMPRIMIR_CAMBIOS:
        print(f"[BLE] -> {texto_json}")


def reiniciar_estados(camino=False):
    """Al cambiar de modo: que la podotáctil (y opcionalmente el camino) se vuelvan a avisar."""
    _podo.reiniciar()
    _personal.reiniciar()
    _ultimo_letrero.update(clave=None, t=-1e9)
    if camino:
        _camino.estado, _camino.candidato, _camino.cuenta = None, None, 0


# ───────────────────────────── servidor BLE ─────────────────────────────
def _al_escribir(_c: BlessGATTCharacteristic, valor, **_):
    global _saludado, _modo, _objetivo, _t_ultima_orden
    try:
        texto = bytes(valor).decode("utf-8").strip()
    except UnicodeDecodeError:
        return
    log.info("  <- app  %s", texto)
    if _loop is None:                 # todavía arrancando: se ignora (la app reintenta al conectar)
        return
    orden = texto.upper()
    with _lock:
        _t_ultima_orden = time.time()
    if not _saludado or orden == "HOLA":
        _saludado = True
        if not _conectado.is_set():
            print("[BLE] App conectada y verificada (recibí su saludo).")
        _conectado.set()
        _loop.call_later(0.05, _enviar_ahora, f"ORIENTA_READY:{VERSION}")
        if MENSAJES_ANTERIORES:
            _loop.call_later(0.20, _camino.enviar)   # el estado actual, al conectar
        if _modo is not None:
            _loop.call_later(0.30, lambda: enviar_json(_mensaje_modo(_modo)))
    if orden == "PERSONAL":
        _personal.responder()
    elif orden == "ESTADO":
        if MENSAJES_ANTERIORES:
            _camino.enviar()
        if _modo is not None:
            enviar_json(_mensaje_modo(_modo))
        _estado.enviar()
    elif orden.startswith("MODO:"):
        nuevo = orden[5:].strip().lower()
        if nuevo not in MODOS:
            print(f"[BLE] Modo desconocido: {nuevo!r}")
            return
        with _lock:
            cambio = nuevo != _modo
            _modo = nuevo
        if cambio:   # el reenvío cada 10 s no genera respuesta
            print(f"[BLE] La app pide modo: {nuevo}")
            enviar_json(_mensaje_modo(nuevo))
    elif orden.startswith("OBJETIVO:"):
        valor_obj = texto[9:].strip()               # el id distingue mayúsculas
        if valor_obj.upper() in ("", "NINGUNO", "TODOS"):
            valor_obj = ""
        with _lock:
            cambio = valor_obj != _objetivo
            _objetivo = valor_obj
        if cambio:
            print(f"[BLE] Objetivo fijado por la app: {valor_obj or 'ninguno'}")
    elif orden.startswith("CENTRO:"):
        with _lock:
            _ordenes.append(texto)   # se guarda tal cual (el id del centro distingue mayúsculas)
    elif orden not in ("HOLA",):
        with _lock:
            _ordenes.append(orden)   # p. ej. "LEER": lo atiende el bucle de visión


def _al_leer(c: BlessGATTCharacteristic, **_):
    return c.value or bytearray()


async def _latido():
    n = 0
    while True:
        await asyncio.sleep(LATIDO_S)
        n += 1
        _enviar_ahora(f"HB:{n}:ts={int(time.time() * 1000)}")


async def _vigilar_conexion():
    """Detecta cuando la app se desconecta (BlueZ deja de tener suscriptores en TX)."""
    global _saludado, _vio_suscripcion
    while True:
        await asyncio.sleep(1.0)
        try:
            hay = await _srv.is_connected()
        except Exception:
            continue                      # backend sin esta función: se usa solo el saludo
        if hay:
            _vio_suscripcion = True
        elif _vio_suscripcion and _conectado.is_set():
            _conectado.clear()
            _saludado = False
            _vio_suscripcion = False
            print("[BLE] La app se desconectó.")


async def _principal(parar):
    global _srv, _loop
    _loop = asyncio.get_running_loop()
    _srv = BlessServer(name=NOMBRE, loop=_loop)
    _srv.read_request_func = _al_leer
    _srv.write_request_func = _al_escribir
    await _srv.add_new_service(NUS_SVC)
    await _srv.add_new_characteristic(
        NUS_SVC, NUS_TX,
        GATTCharacteristicProperties.read | GATTCharacteristicProperties.notify,
        None, GATTAttributePermissions.readable,
    )
    await _srv.add_new_characteristic(
        NUS_SVC, NUS_RX,
        GATTCharacteristicProperties.write | GATTCharacteristicProperties.write_without_response,
        None, GATTAttributePermissions.writeable,
    )
    await _srv.start()
    _listo.set()
    print(f"[BLE] {NOMBRE} {VERSION} anunciandose. Conecta desde la app ORIENTA.")
    latido = asyncio.create_task(_latido())
    vigia = asyncio.create_task(_vigilar_conexion())
    while not parar.is_set():
        await asyncio.sleep(0.2)
    latido.cancel()
    vigia.cancel()
    await _srv.stop()


_parar = threading.Event()


def iniciar():
    """Arranca el servidor BLE en segundo plano. Si falla, la visión sigue igual."""
    global _hilo

    def correr():
        try:
            asyncio.run(_principal(_parar))
        except Exception as e:  # sin Bluetooth: la visión no se cae
            print(f"[BLE] No se pudo iniciar el Bluetooth: {e}")
            print("[BLE] ¿Corriste con sudo -E? ¿Está encendido? (sudo bluetoothctl power on)")

    _hilo = threading.Thread(target=correr, daemon=True)
    _hilo.start()
    _listo.wait(timeout=8)


def detener():
    _parar.set()
    if _hilo:
        _hilo.join(timeout=3)
