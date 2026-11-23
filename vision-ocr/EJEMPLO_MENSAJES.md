# Qué le llega a la app desde la visión (ejemplo real)

Para el equipo de visión/OCR. Todo lo de abajo salió de **correr el código real**
de la app (`PoliticaVision.decidir`) con mensajes como los que manda
`orienta_vision_ble.py` + `puente_ble.py` v2.1, usando el mapa revisado de la
Estación UNI (`aura_mapas.json`, zona `zn_grmw0xnh5q_rev`).
Viaje de ejemplo: **Regular A hacia el norte → Embarque Norte 1 (Línea A), puerta 1**
(`OBJETIVO:pt_grmw0xnh5q_44`).

Archivos de apoyo en esta carpeta: `ejemplo_mensajes_pi.jsonl` (los mensajes tal
cual, uno por línea, para probar) y `ejemplo_registro_app.jsonl` (cómo quedan en
el registro de campo de la app).

## 1. Al conectar

```
app → Pi   HOLA
Pi  → app  ORIENTA_READY:v2.1
Pi  → app  {"t":"camino","estado":"libre"}
app → Pi   OBJETIVO:pt_grmw0xnh5q_44
app → Pi   MODO:camino
Pi  → app  {"t":"modo","modo":"camino","objetivo":"pt_grmw0xnh5q_44"}
Pi  → app  HB:1:ts=1794057600000        (cada 3 s; la app no lo dice)
app → Pi   MODO:camino                    (cada 10 s; el Pi no responde)
```

## 2. Mensaje por mensaje: qué dice la app

| Momento | Lo que manda el Pi | La app dice | Prioridad · vibración |
|---|---|---|---|
| Caminando a la estación (MODO:camino) | `{"t":"camino","estado":"obstruido","causas":["persona"]}` | **Cuidado, camino obstruido al frente: persona. Detente.** | P0 SEGURIDAD · heavy |
| ″ | `{"t":"camino","estado":"libre"}` | (solo vibra) | P3 INFO · light |
| ″ | `{"t":"podotactil","estado":"obstruido","dir":"izq"}` | **La vía podotáctil está obstruida a tu izquierda.** | P0 SEGURIDAD · heavy |
| Toca 👁 (LEER) en la calle | `{"t":"letrero","texto":"Estación UNI","confiable":true,"dir":"frente"}` | **Letrero al frente: Estación UNI.** | P2 NORMAL · light |
| Guía al andén (MODO:estacion), faltan 45 m | `{"t":"letrero","texto":"Embarque Sur 1","confiable":true,"dir":"der","punto":"pt_grmw0xnh5q_15","nombre":"Embarque Sur 1 (Línea A)","rutas":"A","coincide":false}` | **Este letrero dice Embarque Sur 1. Tu embarque es Embarque Norte 1.** | P2 NORMAL · medium |
| faltan 35 m | `{"t":"letrero","texto":"Embarques Norte","confiable":true,"dir":"izq"}` | **Letrero a tu izquierda: Embarques Norte. Vas bien, tu embarque es Embarque Norte 1.** | P2 NORMAL · light |
| faltan 25 m (letrero de la puerta 3 de tu embarque) | `{"t":"letrero","texto":"Embarque Norte 1","confiable":true,"dir":"izq","punto":"pt_grmw0xnh5q_49","nombre":"Embarque Norte 1 (Línea A), puerta 3","rutas":"A","coincide":true}` | **Veo el letrero de tu embarque a tu izquierda: Embarque Norte 1.** | P2 NORMAL · light |
| faltan 10 m | `{"t":"letrero","texto":"Embarque Norte 1","confiable":true,"dir":"frente","punto":"pt_grmw0xnh5q_44","nombre":"Embarque Norte 1 (Línea A), puerta 1","rutas":"A","coincide":true}` | **Confirmado: estás en Embarque Norte 1.** → corrige la posición al punto `pt_grmw0xnh5q_44` | P2 NORMAL · doublePulse |
| 👁 y la lectura es "posible" (1 solo voto) | `{"t":"letrero","texto":"Embarque Norte 1","confiable":false,"dir":"frente"}` | **Letrero al frente, parece decir: Embarque Norte 1. Podría ser tu embarque.** | P2 NORMAL · light |
| Llegó al andén (MODO:anden) | `{"t":"podotactil","estado":"libre","dir":"frente"}` | **Vía podotáctil al frente. Es el borde del andén.** | P2 NORMAL · — |
| ″ | `{"t":"letrero","texto":"Embarque Norte 1","confiable":true,"dir":"frente","punto":"pt_grmw0xnh5q_44","nombre":"Embarque Norte 1 (Línea A), puerta 1","coincide":true}` | (nada) | — |
| Desvío de AURA → la app manda PERSONAL | `{"t":"personal","dir":"der"}` | **Hay personal de la ATU a tu derecha. Puedes pedirle ayuda.** | P2 NORMAL · medium |
| ″ | `{"t":"personal","visible":false}` | **No veo personal de la ATU cerca.** | P2 NORMAL · — |
| 👁 sin letrero a la vista | `{"t":"letrero","texto":""}` | **No veo ningún letrero.** | P2 NORMAL · — |
| En el bus (MODO:reposo) | `{"t":"camino","estado":"obstruido","causas":["persona"]}` | (nada) | — |

P0 corta lo que esté sonando · P2 espera su turno · P3 se descarta si espera más de 5 s.
En `estacion`/`anden` el Pi solo manda letreros **confiables**; los "posibles"
(`confiable:false`) solo llegan como respuesta al botón 👁 (LEER).

## 3. Qué campo controla qué (lo que el OCR puede mejorar)

| Campo | Lo arma | Qué cambia para la persona |
|---|---|---|
| `texto` | `ocs.votar` + léxico | Lo que se dice. Si no pasa el léxico, **no se manda** (no se habla). |
| `confiable` | ≥ 2 votos y mayoría (`Resultado.confiable`) | `false` → "parece decir…" y **nunca confirma el andén**. Subir la tasa de confiables es lo que más ayuda. |
| `dir` | tercio de la caja del letrero (`izq`/`frente`/`der`) | "a tu izquierda / al frente / a tu derecha". |
| `punto`, `nombre` | `mapa_puntos.buscar_punto` | Con `punto` la app compara **por id** (seguro). Sin `punto` compara el texto. |
| `coincide` | `datos_punto`: es el embarque objetivo **en cualquiera de sus puertas** | `true` + cerca (≤ 15 m) o en el andén → "Confirmado: estás en…" y corrige la posición. |
| `rutas` | círculos (`rutas_circulos`), en ≥ 2 lecturas | Hoy solo se registra; sirve para reconocer el embarque si el texto falla (`buscar_punto` por rutas). |

Puntos finos que ya maneja la app (no hace falta repetirlos en el Pi):
- El mismo letrero no se repite antes de 20 s (Pi) / 12 s (app).
- "Embarque Norte" justo después de "Embarque Norte 1" (lectura a medias) no se manda.
- Una vez confirmado el andén, el mismo letrero ya no se vuelve a decir.
- En el bus (`MODO:reposo`) YOLO y OCR están quietos; si llegara algo, la app lo calla.

## 4. Dónde verlo en vivo

- **Raspberry (sin pantalla):** `journalctl -u orienta-vision -f` → líneas `[BLE] -> {…}` = lo que se mandó.
- **App ORIENTA Calibración:** "Registros de prueba" → eventos `vision_rx` (lo que llegó),
  `vision_decision` (qué decidió decir y con qué prioridad), `vision_confirma_anden`, `vision_modo_pi`.
  Desde esta versión el tipo de mensaje va en `msj` y `t` es siempre la hora (antes la pisaba).
- **Sin celular:** `python pruebas/prueba_puente.py src` prueba el puente; `orienta_vision_ble.py video.mp4`
  con las teclas 1-4 cambia de modo.

## 5. Ids del mapa revisado (Estación UNI)

| Embarque | Puertas (id) |
|---|---|
| Embarque Norte 3 (5 | `pt_grmw0xnh5q_4`, `pt_grmw0xnh5q_8` |
| Embarque Sur 1 (Línea A) | `pt_grmw0xnh5q_15` |
| Embarque Norte 2 (Línea B) | `pt_grmw0xnh5q_23`, `pt_grmw0xnh5q_27`, `pt_grmw0xnh5q_30` |
| Embarque Sur 2 (Línea B) | `pt_grmw0xnh5q_33`, `pt_grmw0xnh5q_39` |
| Embarque Norte 1 (Línea A) | `pt_grmw0xnh5q_44`, `pt_grmw0xnh5q_46`, `pt_grmw0xnh5q_49` |
| Embarque Sur 3 (5 | `pt_grmw0xnh5q_51`, `pt_grmw0xnh5q_57` |

Los ids del mapa del 30/09 (`pt_64ba9932fc92`, …) siguen en la zona de respaldo y también valen.
