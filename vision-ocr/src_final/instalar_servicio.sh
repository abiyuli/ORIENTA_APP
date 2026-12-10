#!/bin/bash
# ─────────────────────────────────────────────────────────────────────────────
# ORIENTA — arranque automático de la visión en la Raspberry Pi (SIN pantalla).
#
# Instala un servicio de systemd ("orienta-vision") que:
#   - arranca solo al prender la Pi (no hace falta pantalla, teclado ni SSH),
#   - enciende el Bluetooth y corre orienta_vision_ble.py como root (BLE lo necesita),
#   - si algo falla (cámara desconectada, error), lo vuelve a arrancar a los 3 s.
#
# Uso (UNA vez, desde la carpeta donde están orienta_vision_ble.py, best.pt, etc.):
#     cd ~/orienta
#     sudo bash instalar_servicio.sh
#
# Después:
#     sudo systemctl status orienta-vision       ¿está corriendo?
#     journalctl -u orienta-vision -f            ver los mensajes en vivo ([BLE], [MODO]...)
#     sudo systemctl restart orienta-vision      reiniciar (p. ej. tras copiar código nuevo)
#     sudo systemctl stop orienta-vision         detener (para probar a mano con pantalla)
#     sudo systemctl disable orienta-vision      que ya no arranque solo
# ─────────────────────────────────────────────────────────────────────────────
set -e

if [ "$(id -u)" -ne 0 ]; then
  echo "Ejecuta con sudo:  sudo bash instalar_servicio.sh"; exit 1
fi

CARPETA="$(cd "$(dirname "$0")" && pwd)"
USUARIO="${SUDO_USER:-pi}"
CASA="$(getent passwd "$USUARIO" | cut -d: -f6)"
PYTHON="${PYTHON:-}"
for p in "$PYTHON" "$CARPETA/venv/bin/python" "$CASA/orienta/venv/bin/python"; do
  if [ -n "$p" ] && [ -x "$p" ]; then PYTHON="$p"; break; fi
done
if [ -z "$PYTHON" ] || [ ! -x "$PYTHON" ]; then
  echo "No encontré el Python del entorno (venv). Indícalo así:"
  echo "  sudo PYTHON=/ruta/al/venv/bin/python bash instalar_servicio.sh"; exit 1
fi
for f in orienta_vision_ble.py puente_ble.py best.pt lexico_estaciones.txt aura_mapas.json; do
  [ -e "$CARPETA/$f" ] || { echo "Falta $f en $CARPETA"; exit 1; }
done
"$PYTHON" -c "import bless" 2>/dev/null || { echo "Falta bless:  $PYTHON -m pip install bless"; exit 1; }

cat > /etc/systemd/system/orienta-vision.service <<UNIDAD
[Unit]
Description=ORIENTA vision (YOLO + OCR + Bluetooth ORIENTA-PI)
After=bluetooth.target
Wants=bluetooth.target

[Service]
Type=simple
User=root
WorkingDirectory=$CARPETA
# HOME del usuario: así usa los modelos de EasyOCR ya descargados en ~/.EasyOCR
# (en la estación no hay internet para descargarlos de nuevo).
Environment=HOME=$CASA
Environment=PYTHONUNBUFFERED=1
ExecStartPre=-/usr/sbin/rfkill unblock bluetooth
ExecStartPre=-/usr/bin/bluetoothctl power on
ExecStart=$PYTHON orienta_vision_ble.py
# Ctrl+C "virtual" al detener: el programa cierra la cámara y libera la memoria compartida.
KillSignal=SIGINT
TimeoutStopSec=10
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
UNIDAD

systemctl daemon-reload
systemctl enable orienta-vision
systemctl restart orienta-vision
sleep 2
echo
echo "Listo. La visión arrancará sola cada vez que prendas la Pi."
echo "  carpeta: $CARPETA"
echo "  python : $PYTHON"
echo "  HOME   : $CASA"
echo "Ver mensajes en vivo:  journalctl -u orienta-vision -f"
systemctl --no-pager --lines=5 status orienta-vision || true
