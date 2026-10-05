# orienta-app

App React Native (Expo SDK 57). Ver el README de la raíz para compilar.

## Partes principales

- `src/screens/` — Inicio, Elegir destino, Navegación, Historial, Tutorial y
  pantallas de prueba del equipo (Registros, Prueba guía interior).
- `src/services/aura/` — puente al algoritmo AURA (`modules/aura-nativo`).
- `src/services/routing/RoutePlanner.js` — líneas, horarios y sugerencias.
- `src/data/metropolitano_lima.json` — paraderos, servicios y coordenadas.
- `src/config/appConfig.js` — interruptores: `dispositivoPi`, `gpsSimulado`,
  `registroCampo` (poner en `false` para la versión de usuarios finales).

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
