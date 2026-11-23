# Prueba de campo con visión (cámara del pecho + app ORIENTA)

Cambios del 2/11/2026. Objetivo: ir a la Estación UNI con el Pi y la app, y
probar el viaje completo con la visión: obstáculos, vía podotáctil, letreros y
**confirmación del andén con el letrero**.

## Qué cambió en la app

| Antes | Ahora |
|---|---|
| Hablaban 3 voces sin orden (Kotlin, JS y el Pi) | **Una sola voz con prioridades** (`services/audio/ColaVoz.js`). Kotlin ya no habla (`hablar=false`); JS dice los eventos de AURA |
| La navegación usaba el `BluetoothService` viejo (`'ORIENTA'`) | Usa el **mismo `BLETestService`** que funcionó en la prueba Bluetooth (`services/vision/VisionService.js`) |
| Al entrar decía "Dispositivo Bluetooth desconectado" | Solo avisa si la cámara **estaba conectada y se perdió** |
| "Estación" llegaba como "EstaciÃ³n" (atob sin UTF-8) | Se decodifica UTF-8 (`services/bluetooth/utf8.js`) |
| La visión solo se oía en la pantalla de prueba | En la navegación, según la fase del viaje (`services/vision/PoliticaVision.js`, `hooks/useVisionViaje.js`) |

### Prioridades de la voz

| Nivel | Qué | Regla |
|---|---|---|
| P0 Seguridad | Camino obstruido, podotáctil obstruida | Corta todo; lo cortado se repite después |
| P1 Navegación | Giros, "llegaste", próxima parada, calibración | Solo lo corta P0. Un giro nuevo reemplaza al que aún no se dijo |
| P2 Normal | Interfaz, confirmación del letrero, lo que la persona pidió | Espera a P0/P1 |
| P3 Info | Letrero sin relación, personal ATU, "cámara conectada" | Se descarta si espera más de 5 s. "Camino libre" = solo vibración |

### Fases del viaje

| Fase | Cuándo | La cámara dice |
|---|---|---|
| caminando | Antes de "Guíame al andén" o al bajar del bus | Obstáculos, letreros (P3) |
| estacion | Guía AURA activa | Obstáculos, podotáctil + **letreros comparados con tu embarque** |
| anden | AURA dijo "llegaste" | Podotáctil = "borde del andén" + confirmación final |
| bus | Velocidad > 4 m/s (sigue 45 s tras la última lectura rápida) | Nada, salvo lo que se pida con el botón |

### El letrero como confirmación

Con la guía activa y un letrero `confiable` que dice el embarque de destino
("Embarque Norte 1"):
- a **≤ 15 m** del andén (o ya en el andén): *"Confirmado: estás en Embarque Norte 1"* + corrige la posición (= "Estoy aquí" automático, una vez por guía);
- más lejos: *"Veo el letrero de tu embarque a tu izquierda: Embarque Norte 1"*;
- otro embarque: *"Este letrero dice Embarque Sur 2. Tu embarque es Embarque Norte 1"*.

Tras un **desvío** o "solicitar asistencia" de AURA, la app pregunta al Pi
`PERSONAL`; si ve personal ATU dice *"Hay personal de la ATU a tu derecha. Puedes pedirle ayuda"*.

Botón nuevo **👁 Leer letrero** (sobre "Bajarme en otra", solo con cámara
conectada y fuera del bus): toque = `LEER`; mantener presionado (o acción de
TalkBack) = `PERSONAL`.

## ANTES de salir (en casa)

### 1. Pi (equipo de visión) — actualizado a v2.0 (3/11/2026, ver `CONTRATO_BLE.md`)
- [ ] Copiar al Pi, en una misma carpeta, **todo `vision-ocr/src/`** + `vision-ocr/modelos/best.pt`.
      Incluye el léxico unificado (`lexico_estaciones.txt`) y el mapa de la app (`aura_mapas.json`).
- [ ] **No** copiar `lexico_sugerido_app.txt` dentro del léxico: "Embarque Norte #" ya cubre
      "Embarque Norte 1, 2, 3" (si se ponen separados se confunden entre sí).
- [ ] **No** usar el `aura_mapas.json` viejo del Pi (trae "Mi cuarto", "baño", "Puerta"… que entran al léxico).
- [ ] `sudo -E $(which python) orienta_vision_ble.py` arranca y anuncia `ORIENTA-PI v2.0`.
- [ ] Probar el OCR con una foto o un letrero impreso que diga "Embarque Norte 1": en consola debe salir `CONFIABLE`.
- [ ] Batería para ≥ 2 h y la cámara bien fija en el pecho, mirando al frente.

### 2. App
- [ ] Compilar con `compilar-y-probar.bat` (corre las pruebas y saca los 2 APK). Usar **ORIENTA-calibracion.apk**.
- [ ] Revisar que `registro-compilacion.txt` diga `jest codigo 0` y `apk calibracion codigo 0`.
- [ ] Instalar y dar permiso de **Dispositivos cercanos** (Bluetooth) y ubicación.

### 3. Prueba en casa (20 min)
- [ ] Pantalla "Prueba Bluetooth": conecta, y un letrero con tilde se oye bien ("Estación", no "EstaciÃ³n").
- [ ] Elegir un viaje desde UNI y entrar a la navegación **con el Pi apagado**: no debe decir nada de Bluetooth.
- [ ] Encender el Pi: en ≤ 15 s dice "Cámara conectada" y aparece **CÁM** en azul y el botón 👁.
- [ ] En la terminal del Pi: `[MAPA] Objetivo: 'Embarque …'` y `[MODO] estacion -> camino` (la app tomó el control).
- [ ] Con "Guíame al andén": `[MODO] camino -> estacion`; al llegar: `-> anden`.
- [ ] Cerrar la app: a los 45 s el Pi dice `Sin órdenes de la app … -> modo reposo`.
- [ ] Ponerse delante de la cámara: "Cuidado, camino obstruido…" corta lo que esté sonando.
- [ ] Apagar el Pi: en ≤ 12 s dice "Se desconectó la cámara. Sigo guiándote sin ella." (una sola vez). Encenderlo: "Cámara conectada de nuevo".
- [ ] Tocar 👁 sin letrero: "No veo ningún letrero."
- [ ] Mapa de la casa (pisos): la guía habla con la voz de la app y tocar la tarjeta repite la indicación.

## En la Estación UNI

Llevar: celular con la app, Pi + batería, una segunda persona que anote.
Activar los botones 📍/⚠ del registro. Marcar ⚠ **cada vez** que la voz diga
algo equivocado o se pisen dos mensajes.

1. **Caminando a la estación**: anotar falsos "camino obstruido" por minuto.
2. **En la entrada**: "Guíame al andén" (por ejemplo Línea A al norte → Embarque Norte 1).
   - [ ] "Estoy calibrando" termina antes de "ruta iniciada" (no se cortan).
3. **Entrada → andén**:
   - [ ] Los giros se oyen aunque haya letreros o personal ATU a la vista.
   - [ ] Un obstáculo corta el giro y luego el giro **se repite**.
   - [ ] Cada letrero de embarque visto: ¿dice el correcto? ¿la dirección (izq/frente/der) coincide?
   - [ ] Al acercarse: "Confirmado: estás en Embarque Norte 1" y el punto cercano salta al andén.
4. **En el andén**: podotáctil → "Es el borde del andén".
5. **En el bus**: la cámara **calla** (salvo el botón) y el Pi pasa a `reposo` (YOLO en pausa: menos batería y calor). Revisar en el registro `fase_viaje` → `bus` y `vision_modo_pi` → `reposo`.
6. **Al bajar**: la visión vuelve en ≤ 45 s.

Repetir 2–4 con otro embarque (Sur 2 / Línea B) para probar "Este letrero dice…".

## Qué mirar en el registro después

Eventos nuevos: `vision_estado`, `vision_rx` (cada mensaje del Pi),
`vision_decision` (qué decidió decir y con qué prioridad), `vision_tx`,
`vision_confirma_anden`, `fase_viaje`, `voz_cortada`, `voz_caducada`.

- Letreros leídos vs. letreros reales → precisión del OCR en campo.
- `vision_confirma_anden`: distancia restante en ese momento y si fue correcta.
- `voz_caducada`: si se pierden muchos P3, hay demasiado ruido de visión.

## Si algo falla en el campo

- **No conecta**: Bluetooth del celular encendido, Pi a < 5 m, permiso "Dispositivos cercanos". La pantalla "Prueba Bluetooth" sirve para aislar el problema (cerrarla antes de navegar).
- **Demasiados "camino obstruido"**: subir `UMBRAL_INVASION` o `CONF_OBSTRUCCION` en el Pi (no tocar la app).
- **Se puede volver a lo anterior**: los archivos cambiados tienen copia `*.antes-vision`.
