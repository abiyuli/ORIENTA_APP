# aura-nativo — puente entre ORIENTA (React Native) y aura-algoritmo (Kotlin)

## Qué hace

`aura-algoritmo` (backend de geolocalización, en Kotlin) calcula dónde está el
usuario y lo guía:

- **Exterior**: GPS, avisos a 300 m y a 50 m de la estación (sigue con la
  pantalla apagada gracias a un servicio en primer plano).
- **Interior**: dentro de la estación no hay GPS fiable. Cuenta pasos y rumbo
  con acelerómetro, giroscopio y brújula; con el barómetro detecta cambios de
  piso. Calcula la ruta sobre el mapa grabado con la app de mapeo y da
  indicaciones por voz ("gira a la derecha, escaleras a las 2").

Este módulo compila **las fuentes** de `../../../aura-algoritmo` dentro de la
app (no hay que copiar código) y expone `AuraOrquestador` a JavaScript.

```
Pantallas ─► useAura (hook) ─► AuraService ─┬─► AuraNativo (este módulo, Kotlin) ─► aura-algoritmo
                                            └─► AuraServiceMock (Expo Go / web)
```

## Archivos

| Archivo | Qué es |
|---|---|
| `modules/aura-nativo/android/.../AuraNativoModule.kt` | Módulo Expo: funciones + eventos `onEstado` / `onEvento` |
| `modules/aura-nativo/android/build.gradle` | Compila las fuentes de aura-algoritmo con el Kotlin de la app |
| `src/services/aura/AuraService.js` | API JS (elige nativo o mock solo) |
| `src/services/aura/AuraServiceMock.js` | Mock con las salidas reales de ejemplo del backend |
| `src/hooks/useAura.js` | Hook para pantallas: inicia, pide permisos, vibra por evento |
| `src/redux/slices/auraSlice.js` | Estado `state.aura` |
| `src/data/aura/aura_mapas.json` | Mapa de EJEMPLO. Reemplazar por el exportado de la app de mapeo |

## Uso en una pantalla

```js
import { useAura } from '../hooks/useAura';

const aura = useAura();
// Elegir: aura.opciones.centros[i].zonas[j].puntos[k]
await aura.guiar({ centroId: 'ct_uni', zonaId: 'zn_ingreso', origenId: 'pt_entrada', destinoId: 'pt_anden_n' });
aura.estado?.interior?.siguienteIndicacion?.texto;   // "Gira a la derecha…"
aura.estado?.interior?.restanteM;                     // metros que faltan
aura.ultimoEvento;                                    // { evento: 'llegada', texto: '…' }
aura.repetirIndicacion();                             // botón "repetir"
aura.cancelar();
```

## Compilar y probar (necesita Android Studio)

Expo Go **no** puede cargar este módulo: hace falta un *development build*.
En Expo Go la app sigue funcionando, pero con el mock.

1. Instalar Android Studio (incluye el SDK y un JDK 17). Abrirlo una vez y
   dejar que descargue el SDK (Android 15 / API 35).
2. En Windows, variable de entorno `ANDROID_HOME` =
   `C:\Users\LENOVO\AppData\Local\Android\Sdk` y agregar
   `%ANDROID_HOME%\platform-tools` al `PATH`.
3. Celular Android con *Depuración USB* activada, conectado por USB.
4. En una terminal dentro de `orienta-app`:
   ```
   npx expo prebuild --platform android
   npm run android:dev
   ```
   La primera compilación tarda (10–20 min). En el log debe salir
   `aura-nativo: usando aura-algoritmo en …`.
5. Después, para desarrollar: `npm run start:dev` y abrir la app instalada.

**Probar interior de verdad**: pararse en la "Entrada principal" del mapa y
caminar. Con el mapa de ejemplo las distancias no corresponden a ninguna
estación real; hay que grabar el mapa de UNI / Central con la app de mapeo.

### Si algo falla

- **Plan B si el módulo nativo no compila** (para no quedarse sin app): en
  `orienta-app/package.json` agregar
  ```json
  "expo": { "autolinking": { "exclude": ["aura-nativo"] } }
  ```
  y volver a correr `npx expo prebuild --platform android --clean` y
  `npm run android:dev`. La app compila sin el algoritmo y usa el mock
  (verificado: con eso el módulo deja de enlazarse). Luego se quita la línea.
- *GPS simulado*: en la app compilada el GPS es real. Para probar rutas sin
  moverse: `FEATURES.gpsSimulado = true` en `src/config/appConfig.js`.

- *"no encuentro aura-algoritmo"*: la carpeta debe estar en
  `AURA_BIODISI/aura-algoritmo` (junto a `orienta-app`), o definir
  `auraAlgoritmoDir=C:/ruta/a/aura-algoritmo` en `android/gradle.properties`.
- *EAS Build (en la nube)*: EAS solo sube `orienta-app`. Copiar
  `aura-algoritmo` dentro de `orienta-app/aura-algoritmo` antes de compilar.
- Errores de versión de Kotlin: el módulo usa la del proyecto (2.1.x) y
  `kotlinx-serialization-json` 1.8.1. El núcleo del algoritmo ya se verificó
  compilando con Kotlin 2.1.20.
