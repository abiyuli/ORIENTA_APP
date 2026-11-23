#!/usr/bin/env python3
"""
ORIENTA-PI — el Raspberry Pi 5 como periférico BLE para la app ORIENTA
=======================================================================

Quién busca a quién:
  La app ORIENTA (celular) BUSCA y SE CONECTA; el Raspberry ANUNCIA y espera.
  (Al revés —el Pi buscando al celular con bleak— no funciona: la app no se
  anuncia por Bluetooth.)

Servicio: Nordic UART Service (NUS). Deben coincidir con
orienta-app/src/services/bluetooth/BLETestService.js:
  Servicio   6E400001-B5A3-F393-E0A9-E50E24DCCA9E
  RX (write) 6E400002-B5A3-F393-E0A9-E50E24DCCA9E   celular -> Pi
  TX (notify)6E400003-B5A3-F393-E0A9-E50E24DCCA9E   Pi -> celular
  Nombre     ORIENTA-PI

Mensajes (texto UTF-8):
  Celular -> Pi  "HOLA"     (la app lo manda sola al conectar)
  Pi -> Celular  "ORIENTA_READY:v1.0"
  Pi -> Celular  {"tipo":"prueba","mensaje":"Hola desde Raspberry Pi 5","numero":1}
  Pi -> Celular  "HB:<n>:ts=<unix_ms>"        cada 3 s (sigue conectado)
  Celular -> Pi  cualquier texto   ->  Pi responde "ECHO:<texto>"
  Celular -> Pi  "PRUEBA"          ->  Pi manda otro JSON de prueba
  Celular -> Pi  un JSON           ->  Pi lo lee y responde {"tipo":"ack",...}

Instalación (Raspberry Pi OS Bookworm; ahí "pip install" directo da error):
  sudo apt update
  sudo apt install -y python3-venv python3-dbus bluetooth bluez
  python3 -m venv --system-site-packages ~/orienta-venv
  ~/orienta-venv/bin/pip install bless

Ejecutar:
  sudo ~/orienta-venv/bin/python orienta_pi.py

Comprobar el Bluetooth del Pi:
  sudo bluetoothctl show        -> debe decir "Powered: yes"
  (si no:  sudo bluetoothctl power on)

Si falla el anuncio ("advertising"), activar el modo experimental de BlueZ:
  sudo systemctl edit bluetooth
    [Service]
    ExecStart=
    ExecStart=/usr/libexec/bluetooth/bluetoothd --experimental
  sudo systemctl daemon-reload && sudo systemctl restart bluetooth

En el celular: NO emparejar desde Ajustes. Abrir "ORIENTA Calibración" ->
"Prueba Bluetooth (Raspberry)" -> Conectar, y aceptar "Dispositivos cercanos".
"""

import asyncio
import json
import logging
import time

from bless import (
    BlessServer,
    BlessGATTCharacteristic,
    GATTCharacteristicProperties,
    GATTAttributePermissions,
)

NUS_SVC = "6E400001-B5A3-F393-E0A9-E50E24DCCA9E"
NUS_RX = "6E400002-B5A3-F393-E0A9-E50E24DCCA9E"  # celular -> Pi (write)
NUS_TX = "6E400003-B5A3-F393-E0A9-E50E24DCCA9E"  # Pi -> celular (notify)
NOMBRE = "ORIENTA-PI"
VERSION = "v1.0"
LATIDO_S = 3.0

logging.basicConfig(level=logging.INFO, format="%(asctime)s  %(message)s", datefmt="%H:%M:%S")
log = logging.getLogger("orienta-pi")

servidor: BlessServer | None = None
bucle: asyncio.AbstractEventLoop | None = None
latidos = 0
pruebas = 0
saludado = False


def enviar(texto: str) -> None:
    """Pi -> celular por TX (notify)."""
    if servidor is None:
        return
    car = servidor.get_characteristic(NUS_TX)
    if car is None:
        return
    car.value = bytearray(texto.encode("utf-8"))
    servidor.update_value(NUS_SVC, NUS_TX)
    log.info("  -> celular  %s", texto)


def enviar_json(datos: dict) -> None:
    enviar(json.dumps(datos, ensure_ascii=False, separators=(",", ":")))


def mensaje_prueba() -> dict:
    global pruebas
    pruebas += 1
    return {"tipo": "prueba", "mensaje": "Hola desde Raspberry Pi 5", "numero": pruebas}


async def despues(segundos: float, accion) -> None:
    await asyncio.sleep(segundos)
    accion()


def programar(segundos: float, accion) -> None:
    asyncio.run_coroutine_threadsafe(despues(segundos, accion), bucle)


def al_escribir(caracteristica: BlessGATTCharacteristic, valor, **_) -> None:
    """El celular escribió en RX. El primer mensaje confirma que ya escucha TX."""
    global saludado
    try:
        texto = bytes(valor).decode("utf-8").strip()
    except UnicodeDecodeError:
        log.warning("  <- celular  (bytes no UTF-8: %r)", bytes(valor))
        return
    log.info("  <- celular  %s", texto)

    if not saludado:
        saludado = True
        programar(0.05, lambda: enviar(f"ORIENTA_READY:{VERSION}"))
        programar(0.30, lambda: enviar_json(mensaje_prueba()))

    if texto.upper() == "PRUEBA":
        programar(0.08, lambda: enviar_json(mensaje_prueba()))
        return

    if texto.startswith("{"):
        try:
            datos = json.loads(texto)
            programar(0.08, lambda: enviar_json({"tipo": "ack", "recibido": datos.get("tipo", "?")}))
            return
        except json.JSONDecodeError:
            pass  # no era JSON: se trata como texto

    if texto.upper() != "HOLA":
        programar(0.08, lambda: enviar(f"ECHO:{texto}"))


def al_leer(caracteristica: BlessGATTCharacteristic, **_) -> bytearray:
    return caracteristica.value or bytearray()


async def latido() -> None:
    global latidos
    while True:
        await asyncio.sleep(LATIDO_S)
        latidos += 1
        enviar(f"HB:{latidos}:ts={int(time.time() * 1000)}")


async def main() -> None:
    global servidor, bucle
    bucle = asyncio.get_running_loop()

    servidor = BlessServer(name=NOMBRE, loop=bucle)
    servidor.read_request_func = al_leer
    servidor.write_request_func = al_escribir

    await servidor.add_new_service(NUS_SVC)
    await servidor.add_new_characteristic(
        NUS_SVC, NUS_TX,
        GATTCharacteristicProperties.read | GATTCharacteristicProperties.notify,
        None,
        GATTAttributePermissions.readable,
    )
    await servidor.add_new_characteristic(
        NUS_SVC, NUS_RX,
        GATTCharacteristicProperties.write | GATTCharacteristicProperties.write_without_response,
        None,
        GATTAttributePermissions.writeable,
    )
    await servidor.start()

    log.info("=" * 55)
    log.info("OK  %s en modo periferico BLE", NOMBRE)
    log.info("   Servicio : %s", NUS_SVC)
    log.info("   TX notify: %s", NUS_TX)
    log.info("   RX write : %s", NUS_RX)
    log.info("=" * 55)
    log.info("Esperando conexion del celular... (Ctrl+C para salir)")

    tarea = asyncio.create_task(latido())
    try:
        await asyncio.Event().wait()
    finally:
        tarea.cancel()
        await servidor.stop()
        log.info("Periferico detenido.")


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        log.info("Detenido por el usuario.")
