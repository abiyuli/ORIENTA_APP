# Visión (Raspberry Pi 5) ↔ app ORIENTA por Bluetooth — contrato v2.2

**Arquitectura B: la app manda.** La app sabe en qué parte del viaje está la
persona y le dice al Pi **qué** procesar. El Pi decide **cómo** (núcleos, YOLO,
OCR) y solo manda lo que ese momento necesita. Así se gasta menos batería, el
Pi se calienta menos y la persona no escucha avisos que no le sirven.

Montaje: cámara al cuello mirando al frente · Raspberry en una caja en la
correa · celular en la mano o en el bolsillo (la voz sale del celular).

## Archivos

| Dónde | Archivo | Qué hace |
|---|---|---|
| Pi | `src/orienta_vision_ble.py` | Programa principal: cámara + YOLO (núcleos 1-2) + OCR (núcleo 3), obedece el MODO |
| Pi | `src/puente_ble.py` (v2.1) | Servidor BLE "ORIENTA-PI": recibe órdenes, detecta si la app se desconecta, filtra y manda avisos |
| Pi | `src/ocr_senaletica.py`, `src/mapa_puntos.py` | OCR de letreros, letrero → punto del mapa |
| Pi | `src/lectura_rapida.py` | Una pasada de OCR = detector una vez + gris e invertida (2 votos) |
| Pi | `src/rutas_circulos.py` | Rutas en círculos, también vistos en perspectiva (elipses) |
| Pi | `src/lexico_estaciones.txt` | Léxico unificado (84 entradas) |
| Pi | `src/aura_mapas.json` | **El mismo mapa que la app** (`orienta-app/src/data/aura/aura_mapas.json`) |
| Pi | `modelos/best.pt` | Pesos YOLO (6 clases). No va a GitHub |
| App | `src/services/vision/MensajesVision.js` | Mensajes, MODOS, fase → modo |
| App | `src/services/vision/VisionService.js` | Conexión, manda MODO/OBJETIVO, reenvío cada 10 s |
| App | `src/services/vision/PoliticaVision.js` | Qué decir y con qué prioridad (compara el punto del letrero con el embarque) |
| App | `src/hooks/useVisionViaje.js` | Une la fase del viaje con el Pi |

Si se cambia un mensaje, cambiar a la vez `puente_ble.py` y los `.js` de la app.

## Modos

| Fase del viaje (app) | Orden | YOLO | OCR | Qué avisa el Pi |
|---|---|---|---|---|
| caminando (o al bajar del bus) | `MODO:camino` | sí | solo con LEER | camino obstruido/libre, podotáctil **obstruida** |
| estacion (guía AURA activa) | `MODO:estacion` | sí | **automático** | lo anterior + letreros (solo CONFIABLES) con su punto del mapa |
| anden (AURA dijo "llegaste") | `MODO:anden` | sí | automático | lo anterior + podotáctil **libre** (= borde del andén) |
| bus / fuera del viaje | `MODO:reposo` | **no** | solo con LEER | nada (solo el latido) |

- **Sin app conectada** (`ESPERAR_APP = True`): pausa total hasta que la app
  salude (`HOLA`); si la app se desconecta, vuelve a la pausa. Con ventana, las
  teclas 1/2/3/4 prueban reposo/camino/estacion/anden sin celular.
- **App conectada que no manda MODO** (APK viejo) o **sin Bluetooth**: el Pi usa
  `MODO_SIN_APP = "estacion"` (todo encendido, como antes).
- **Seguridad de batería**: la app reenvía el MODO cada 10 s (y con cada latido
  que recibe). Si el Pi pasa `SIN_ORDENES_S` = 45 s sin órdenes, se pone en reposo.
- **Personal ATU**: solo se informa si la app pregunta (`PERSONAL`), y la app solo
  pregunta tras un **desvío** o "solicitar asistencia" de AURA.

### Prioridad de cada etiqueta YOLO

| Clase | camino | estacion | anden | reposo |
|---|---|---|---|---|
| person / obstacle / ATU personal en la zona de paso | P0 | P0 | P0 | — |
| obstructed tactile paving | P0 | P0 | P0 | — |
| free tactile paving | — | P3 | P2 "borde del andén" | — |
| metro signage → OCR | con LEER | auto, P2 si es tu embarque | auto, P2 | con LEER |
| ATU personal (como ayuda) | tras desvío | tras desvío | tras desvío | — |

P0 corta todo (ColaVoz) · P1 navegación · P2 normal · P3 info (caduca a los 5 s).

## Órdenes app → Pi (texto)

| Orden | Respuesta |
|---|---|
| `HOLA` (automática al conectar) | `ORIENTA_READY:v2.1` + estado del camino + modo actual |
| `OBJETIVO:<pt_id>` | (nada) Embarque de destino. El Pi limita la búsqueda a su estación. `OBJETIVO:NINGUNO` lo borra |
| `MODO:<reposo\|camino\|estacion\|anden>` | `{"t":"modo",…}` solo si **cambió** (el reenvío no responde) |
| `LEER` | Si el OCR ya está leyendo: el último letrero. Si no: enciende YOLO+OCR hasta 6 s y responde con la primera lectura confiable (o la mejor "posible", o `texto:""`) |
| `PERSONAL` | `{"t":"personal","dir":…}` o `{"t":"personal","visible":false}` |
| `ESTADO` | Reenvía el camino y el modo |
| `CENTRO:<ct_id>` | (nada) Limita la búsqueda de puntos (normalmente no hace falta: lo fija OBJETIVO) |

Al conectar, la app manda en orden: `HOLA` → `OBJETIVO:…` → `MODO:…`. Tras una
reconexión lo repite todo (el Pi pudo reiniciarse). Al salir del viaje manda
`MODO:reposo` y desconecta.

## Mensajes Pi → app (JSON, < 240 bytes)

| Mensaje | Cuándo |
|---|---|
| `{"t":"modo","modo":"estacion","objetivo":"pt_64ba9932fc92"}` | Cambió el modo (o ESTADO / HOLA) |
| `{"t":"camino","estado":"obstruido","causas":["persona"]}` | Obstáculo en la zona de paso **1 s seguido** |
| `{"t":"camino","estado":"libre"}` | Libre 0,6 s seguidos (la app solo vibra) |
| `{"t":"letrero","texto":"Embarque Norte 1","confiable":true,"dir":"izq","punto":"pt_64ba9932fc92","nombre":"Embarque Norte 1 (Línea A)","rutas":"A","coincide":true}` | OCR confiable en estacion/anden, o respuesta a LEER |
| `{"t":"letrero","texto":""}` | LEER y no se leyó nada |
| `{"t":"personal","dir":"der"}` / `{"t":"personal","visible":false}` | Respuesta a PERSONAL |
| `{"t":"podotactil","estado":"obstruido"\|"libre","dir":"frente"}` | Cambia lo que se ve (4 detecciones); la libre solo en estacion/anden |
| `HB:<n>:ts=<ms>` | Cada 3 s |

- `punto`, `nombre`, `coincide`: solo si el letrero se reconoció como un punto de
  `aura_mapas.json`. **La app compara `punto` con el id del embarque** (más
  seguro que comparar textos). Sin `punto`, compara el texto como antes.
- `rutas`: rutas leídas en los círculos (`"5 8 9"`), si se leyeron en ≥ 2 lecturas.
- `tam` (v2.2): ancho del letrero / ancho de la imagen (0–1). Más grande = más cerca.
  Con una webcam de ~70° y un letrero de ~1,8 m: 0,18 ≈ 7 m, 0,3 ≈ 4 m (calibrar en campo).
- `dir`: tercio de la imagen (`izq` / `frente` / `der`). No se estima distancia.
- **Para no repetir voz**: el mismo letrero no se repite antes de 20 s, y una
  lectura a medias ("Embarque Norte" justo después de "Embarque Norte 1") no se
  manda. El mensaje `estado` de v1.2 (cada 1 s) queda apagado (`ENVIAR_ESTADO`).

## Paso a paso en el Raspberry Pi

1. Copiar al Pi, en **una misma carpeta** (p. ej. `~/orienta/`), todo
   `vision-ocr/src/` + `vision-ocr/modelos/best.pt`.
2. **Mapa**: usar `src/aura_mapas.json` (= el de la app, solo estaciones). El
   `aura_mapas.json` viejo del Pi trae puntos de prueba ("Mi cuarto", "baño",
   "Puerta", "máquina de cafe"…): se agregan solos al léxico y producen
   lecturas falsas en la estación. Los ids de los embarques son los mismos.
3. Entorno (una vez): `source ~/orienta/venv/bin/activate && pip install bless`
4. Ejecutar: `sudo -E ~/orienta/venv/bin/python orienta_vision_ble.py`
   - Debe salir `[BLE] ORIENTA-PI v2.1 anunciandose` y `ESPERANDO CONEXION CON LA APP ORIENTA...`.
   - Al conectar la app: `App conectada: empieza la detección`, `[MAPA] Objetivo: 'Embarque Norte 1 (Línea A)'` y `[MODO] … -> camino`.
5. Prueba sin celular con un video: `python orienta_vision_ble.py video.mp4`
   (teclas 1-4 cambian de modo si hay pantalla).
6. **Arranque automático, sin pantalla** (lo normal en uso real): una sola vez,
   `cd ~/orienta && sudo bash instalar_servicio.sh`. Desde ahí la visión arranca
   sola al prender la Pi y se reinicia sola si falla. Ver qué pasa (desde una
   laptop por SSH): `journalctl -u orienta-vision -f`. Para probar a mano con
   pantalla: `sudo systemctl stop orienta-vision` (si no, la cámara está ocupada).
   Después de copiar código nuevo: `sudo systemctl restart orienta-vision`.
   Apagar sin pantalla: `sudo poweroff` por SSH (desenchufar en caliente puede dañar la microSD).
7. Opcional, más rápido: exportar YOLO a NCNN (`yolo export model=best.pt format=ncnn`)
   y poner `MODELO = "best_ncnn_model"`.

## Ajustes (sin tocar la app)

| Síntoma | Parámetro (Pi) |
|---|---|
| Demasiados "camino obstruido" | `TIEMPO_OBSTRUIDO_S`, `UMBRAL_INVASION`, `CONF_OBSTRUCCION` y el corredor `ROI_Y_ARRIBA` / `ROI_X_ARRIBA` / `ROI_X_ABAJO` (trapecio, v2.2) en `orienta_vision_ble.py` |
| El letrero se repite mucho / muy poco | `REPETIR_LETRERO_S` en `puente_ble.py` |
| LEER tarda o no alcanza | `LEER_VENTANA_S` |
| Se apaga solo con el celular en el bolsillo | Subir `SIN_ORDENES_S` y revisar batería "Sin restricciones" en el celular |
| Quiero también letreros "posibles" automáticos | `SOLO_CONFIABLE_AUTO = False` |

## Verificado (3/11/2026, en la nube, con best.pt real y video sintético)

v2.1 (con lectura_rapida y rutas_circulos nuevos del equipo de visión):
- Sin app: pausa (0 detecciones/s). Al recibir HOLA empieza la detección.
- Una pasada de OCR: ~0,7 s (2 votos); la primera con enderezado ~2,9 s.
- LEER en camino: 1,0 s; en reposo: 0,9 s, confiable y con punto.
- Al volver a estacion: letrero en ~1 s. Ruta del círculo "A" leída bien.
- Sin órdenes de la app → reposo automático.

v2.0: "Embarque Norte 1" → `punto pt_64ba9932fc92`, `coincide:true`;
"Embarque Sur 2" → `pt_9afae4612f3c`, `coincide:false`.
Tiempos medidos en la nube con 2 núcleos: en la Pi 5 serán distintos.

## Fusión pasos + letreros (v2.2, 7/11/2026)

Dentro de la estación la posición la llevan los **pasos** (AURA). Cada letrero
**confiable** con `punto` del mapa es un punto de control: la app
(`services/vision/FusionLetrero.js`) **corrige la posición en silencio** —sin que la
persona se detenga ni toque nada— si:

| Regla | Valor |
|---|---|
| Fase | `estacion` o `anden` (guía al andén activa) |
| Letrero cercano | `tam` ≥ 0,18 (sin `tam` = Raspberry viejo: no corrige) |
| Salto posible | ≤ 8 m de donde dicen los pasos: corrige. 8–40 m: solo si otra lectura del mismo punto llega en ≤ 45 s. > 40 m: nunca |
| Repetición | no corrige dos veces al mismo punto en 15 s |

- La puerta: el letrero dice lo mismo en todas las puertas de un embarque; se toma la
  puerta de ese embarque más cercana a la posición, y se corrige al **nodo del pasillo**
  frente a ella (el letrero se lee desde el pasillo).
- La ruta recalculada que sigue a la corrección **no se anuncia** (`useAura.corregirPosicion`).
  Lo mismo al confirmar el andén ("Confirmado: estás en…"), que antes repetía la confirmación
  a los 20 s.
- Registro: `vision_fusion` (cada decisión con su motivo) y `vision_corrige_posicion`.

En el Raspberry (`mapa_puntos.py`, reglas tomadas de `aura_localizacion.py`):
- **Alias** en `src/aura_alias_ocr.json` (o `"aliases"` en el punto del mapa):
  `[{"punto": "Embarque Sur 3", "textos": ["EMBARQUE SUR EXPRESO (9 8 5)"]}]`. "Embarque Sur 3"
  vale para todas sus puertas. Las palabras del alias entran al léxico del OCR; las letras y
  números sueltos son rutas (se verifican con los círculos). Los de ahora son los de la demo
  de `aura_localizacion.py`: **reemplazarlos por lo que dicen los letreros reales**.
- Si las rutas leídas contradicen el embarque ("Norte 2" con círculo "A"), no se manda `punto`.
- Dos lugares distintos igual de parecidos (< 5 puntos): no se elige ninguno.
- Prueba: `python pruebas/prueba_mapa_puntos.py` (16 casos).
