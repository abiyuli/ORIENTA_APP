# orienta-app

App React Native (Expo SDK 57). Ver el README de la raíz para compilar.

## Partes principales

- `src/screens/` — Inicio, Elegir destino, Navegación, Historial, Tutorial y
  pantallas de prueba del equipo (Registros, Prueba guía interior).
- `src/services/aura/` — puente al algoritmo AURA (`modules/aura-nativo`).
- `src/services/routing/RoutePlanner.js` — líneas, horarios y sugerencias.
- `src/data/metropolitano_lima.json` — paraderos, servicios y coordenadas.
- `src/config/appConfig.js` — interruptores: `dispositivoPi`, `gpsSimulado`,
  `registroCampo`, `camaraSimulada` (poner en `false` para la versión de usuarios finales).

## Probar la geolocalización sin la cámara

En la edición **Calibración** (la que sale por defecto de `compilar-y-probar.bat`):

- **Exterior (GPS):** con el Raspberry apagado la guía funciona igual (la app reintenta
  en silencio). Para probar una ruta sin moverse, poner `gpsSimulado: true` en
  `appConfig.js`: el GPS recorre las paradas de la ruta elegida cada 5 s.
- **Interior (pasos):** «Guíame al andén» en la estación, o la pantalla «Prueba guía
  interior» (laboratorio) para elegir zona, origen y destino y usar «Estoy aquí».
- **Cámara simulada** (`camaraSimulada`): durante el viaje aparecen dos botones a la
  derecha. **🎥 Simular cámara** deja de buscar el Pi y lo reemplaza; **👁 Simular** elige
  qué «ve» la cámara: un letrero cercano a 2, 4 o 6 m (como la cámara del pecho, quieta y
  mirando al frente), «no veo letrero», una persona en el camino, camino libre, el borde
  del andén o personal de la ATU. Los mensajes tienen el formato del Pi
  (`services/vision/CamaraSimulada.js`) y pasan por lo mismo que la cámara real: avisos
  (`PoliticaVision`), corrección de la posición por letrero (`FusionLetrero`; solo con el
  letrero a ≤ 3,4 m, como con el Pi), confirmación del andén y el registro de campo
  (marcados `simulado: true`). Volver a tocar 🎥 regresa a la cámara real.
- **Calibrar la distancia al letrero:** con la cámara al pecho, pararse a 2, 4 y 6 m de
  un letrero, anotar el `tam` de cada lectura (registro: `vision_rx`) y pasarlo a
  `calibrarCamara()` de `services/vision/distanciaLetrero.js`; el resultado va en
  `CALIBRACION_CAMARA`.

## Firma

Los APK que se reparten deben ir firmados con la **clave de ORIENTA**, que NO
está en el repositorio. Quien compila versiones para repartir necesita:

1. El archivo `orienta-release.jks` (lo guarda la responsable del proyecto;
   pídeselo por un canal privado, nunca por el repositorio).
2. En `C:\Users\<tu-usuario>\.gradle\gradle.properties` (créalo si no existe):

   ```
   ORIENTA_STORE_FILE=C:/ruta/a/orienta-release.jks
   ORIENTA_STORE_PASSWORD=la-contraseña
   ORIENTA_KEY_ALIAS=orienta
   ORIENTA_KEY_PASSWORD=la-contraseña
   ```

Antes de cada versión que se reparte, sube `versionCode` en
`android/app/build.gradle` (y en `app.json`): 1, 2, 3…
