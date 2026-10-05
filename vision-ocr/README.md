# vision-ocr — Procesamiento de imágenes (OCR)

Aquí va el algoritmo que lee texto de la cámara (letreros de paradero, número
de bus, carteles de estación) para decírselo a la persona usuaria.

## Estructura sugerida

```
vision-ocr/
├── README.md            este archivo
├── requirements.txt     dependencias de Python (pip install -r requirements.txt)
├── src/                 código del OCR (preprocesado, detección, lectura)
├── pruebas/             pruebas automáticas (pytest)
├── modelos/             modelos entrenados (.tflite, .onnx…) — NO se suben, ver abajo
└── fotos/               fotos de prueba — NO se suben, ver abajo
```

## Qué no se sube a GitHub

- **Modelos** (`modelos/`): pesan mucho. Súbelos a Drive y anota aquí el enlace
  y la versión de cada uno.
- **Fotos de prueba** (`fotos/`): pueden mostrar caras o placas de personas.
  Guárdalas en Drive del equipo. Sí se pueden subir unas pocas fotos de ejemplo
  sin personas, pequeñas, en `pruebas/ejemplos/`.

## Relación con la app

El OCR corre en el dispositivo externo (Raspberry Pi 5) y manda el texto al
celular por Bluetooth (BLE). El lado del celular ya existe, en pausa:
`orienta-app/src/services/bluetooth/` y `orienta-app/rpi/orienta_pi.py`
(servidor BLE de ejemplo). Se activa con `FEATURES.dispositivoPi` en
`orienta-app/src/config/appConfig.js`.
