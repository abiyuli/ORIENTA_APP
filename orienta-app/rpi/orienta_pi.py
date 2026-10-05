#!/usr/bin/env python3
"""
ORIENTA-PI — BLE Peripheral (Nordic UART Service)
==================================================
Raspberry Pi 4  ·  Python >= 3.9  ·  BlueZ

Protocolo con la app ORIENTA:
  Al conectar      Pi -> App  "ORIENTA_READY:v1.0"
  Cada 3 s         Pi -> App  "HB:<n>:ts=<unix_ms>"
  App escribe msg  Pi -> App  "ECHO:<msg>"

UUIDs (Nordic UART Service):
  Servicio  6E400001-B5A3-F393-E0A9-E50E24DCCA9E
  TX notify 6E400003-B5A3-F393-E0A9-E50E24DCCA9E  (Pi -> App)
  RX write  6E400002-B5A3-F393-E0A9-E50E24DCCA9E  (App -> Pi)

Instalacion rapida:
  sudo apt update && sudo apt install -y python3-pip python3-dbus bluetooth bluez
  pip3 install bless
  sudo python3 orienta_pi.py

Si el advertising falla, activar modo experimental en BlueZ:
  sudo nano /etc/systemd/system/bluetooth.target.wants/bluetooth.service
  -> agregar --experimental al ExecStart
  sudo systemctl daemon-reload && sudo systemctl restart bluetooth
"""

import asyncio
import logging
import time

from bless import (
    BlessServer,
    BlessGATTCharacteristic,
    GATTCharacteristicProperties,
    GATTAttributePermissions,
)

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s  %(message)s",
    datefmt="%H:%M:%S",
)
log = logging.getLogger(__name__)

# UUIDs — deben coincidir exactamente con BLETestService.js en la app
NUS_SVC     = "6E400001-B5A3-F393-E0A9-E50E24DCCA9E"
NUS_RX      = "6E400002-B5A3-F393-E0A9-E50E24DCCA9E"   # App -> Pi  (write)
NUS_TX      = "6E400003-B5A3-F393-E0A9-E50E24DCCA9E"   # Pi  -> App (notify)
DEVICE_NAME = "ORIENTA-PI"

_server: BlessServer = None
_loop: asyncio.AbstractEventLoop = None
_hb_count = 0
_greeted = False


def tx_send(text: str) -> None:
    """Envia texto al telefono por la caracteristica TX (notify)."""
    if _server is None:
        return
    char = _server.get_characteristic(NUS_TX)
    if char is None:
        return
    char.value = bytearray(text.encode("utf-8"))
    _server.update_value(NUS_SVC, NUS_TX)
    log.info("  -> App   %s", text)


def on_write(characteristic: BlessGATTCharacteristic, value, **_) -> None:
    """
    Callback: el telefono escribio en la caracteristica RX.
    El primer write confirma que el telefono ya esta suscrito al TX.
    """
    global _greeted
    try:
        msg = bytes(value).decode("utf-8").strip()
    except Exception:
        return

    log.info("  <- App   %s", msg)

    if not _greeted:
        _greeted = True
        asyncio.run_coroutine_threadsafe(
            _send_after(0.05, "ORIENTA_READY:v1.0"), _loop
        )

    asyncio.run_coroutine_threadsafe(
        _send_after(0.08, f"ECHO:{msg}"), _loop
    )


async def _send_after(delay: float, text: str) -> None:
    await asyncio.sleep(delay)
    tx_send(text)


async def heartbeat_loop() -> None:
    global _hb_count
    while True:
        await asyncio.sleep(3.0)
        _hb_count += 1
        ts = int(time.time() * 1000)
        tx_send(f"HB:{_hb_count}:ts={ts}")


async def main() -> None:
    global _server, _loop
    _loop = asyncio.get_running_loop()

    _server = BlessServer(name=DEVICE_NAME, loop=_loop)
    _server.read_request_func  = lambda ch, **kw: ch.value
    _server.write_request_func = on_write

    await _server.add_new_service(NUS_SVC)

    # TX: Pi -> App (notify)
    await _server.add_new_characteristic(
        NUS_SVC,
        NUS_TX,
        GATTCharacteristicProperties.notify,
        None,
        GATTAttributePermissions.readable,
    )

    # RX: App -> Pi (write / write-without-response)
    await _server.add_new_characteristic(
        NUS_SVC,
        NUS_RX,
        GATTCharacteristicProperties.write
        | GATTCharacteristicProperties.write_without_response,
        None,
        GATTAttributePermissions.writeable,
    )

    await _server.start()

    log.info("=" * 55)
    log.info("OK  %s  en modo periferico BLE", DEVICE_NAME)
    log.info("   Servicio : %s", NUS_SVC)
    log.info("   TX notify: %s", NUS_TX)
    log.info("   RX write : %s", NUS_RX)
    log.info("=" * 55)
    log.info("Esperando conexion del celular... (Ctrl-C para salir)")

    asyncio.ensure_future(heartbeat_loop())

    stop = asyncio.Event()
    try:
        await stop.wait()
    except asyncio.CancelledError:
        pass
    finally:
        await _server.stop()
        log.info("Periferico detenido.")


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        log.info("\nDetenido por el usuario.")
