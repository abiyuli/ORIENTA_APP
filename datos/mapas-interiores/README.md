# Mapas interiores (exportados de la app de mapeo)

- `aura_mapas.json` — exportación original, sin tocar (incluye puntos de
  prueba: casas, Plaza San Miguel…).
- `aura_mapas_limpio.json` — versión limpia: 5 estaciones + Estación UNI con
  sus 6 embarques y conexiones inferidas (5/10/2026).

La app usa la copia en `orienta-app/src/data/aura/aura_mapas.json`. Si mapean
una estación nueva, guarden aquí la exportación original y pidan regenerar la
versión limpia.

## Grabación nueva → mapa de la app y de la Raspberry (desde 7/11/2026)

1. En ORIENTA Calibración: grabar (espina: pasillo al medio + cada puerta) y **Exportar mapa**.
2. Copiar el export aquí y correr, desde la carpeta del repo:
   `python datos/mapas-interiores/preparar_mapa.py datos/mapas-interiores/aura_mapas_AAAA-MM-DD_HH-MM.json`
   (`--solo-revisar` muestra el reporte sin escribir; `--escala 0.8` si se midió el largo real).
3. El script revisa la grabación (pasillo recto, puertas a 1,5 m, puertas repetidas juntadas,
   nombres "Embarque Norte 1 (Línea A), puerta 2"), la compara con el mapa anterior (embarques,
   líneas, orden, largo, rumbo, GPS de la entrada) y escribe **el mismo archivo** en:
   `aura_mapas_limpio.json` (aquí), `orienta-app/src/data/aura/aura_mapas.json` y `vision-ocr/src/aura_mapas.json`.
4. Compilar la app y copiar `vision-ocr/src/aura_mapas.json` a la Raspberry.

La zona revisada lleva `"basadoEn": "<id grabado>"`: con la app nueva, la grabación cruda que
quedó guardada en el celular deja de usarse sola. Los nodos del pasillo llevan `"interno": true`
(el OCR no los busca en letreros).

- `aura_mapas_2026-11-03_12-15.json` — grabación original de la UNI (3/11), sin tocar.

## Estación Central: qué falta confirmar (revisión del 29/11/2026)

La zona `zn_central_rev` (de `preparar_central.py`) sale del recorrido principal de Gustavo
(21/11, 17:33–17:56). Los recorridos «Sur» y «Norte (Solo)» del mismo día (18:03–18:17) se
grabaron como una sola vuelta que cierra con ~4 m de error y dan andenes rectos y paralelos
a ~13 m; al compararlos con la zona actual hay diferencias que solo la wincha resuelve:

- **Largos:** el andén sur de la zona actual es ~28 % más largo (p. ej. Sur 9 → Sur 8: 54 m
  en la zona, 27 m en el recorrido «Sur»). Medir un tramo y corregir la escala.
- **Norte 5 (8, 9):** la zona lo pone en la curva, ~16 m fuera del andén norte; en el
  recorrido «Norte (Solo)» queda en el extremo del andén norte, 4 m después de la Salida Norte 1.
- ~~**«Pasillo Sur a Norte»** (recorrido «Sur», a mitad del andén sur): ¿cruza al andén norte?~~
  **Confirmado (8/12/2026, Yuliana): NO.** Por en medio hay obstáculos. Los andenes Norte y Sur
  solo se unen por los extremos: el recorrido es un óvalo, los lados largos y paralelos son los
  andenes y las curvas de los extremos son los cruces. La zona `zn_central_rev` ya es así (sin
  conexión a mitad de andén; un extremo por `pt_central_CXN`, el otro por la curva
  `CVS`–`CVA`–`CVN`), así que el mapa no cambió. Si se graba de nuevo, no marcar ese punto
  como cruce.
- **Anchos:** sin `ancho` la guía es por línea. En la simulación con esta zona
  (`CorreccionRumboTest`, «recorrido con el mapa real de la Central», 60 recorridos): llegadas
  con el teléfono girado 20° = 80 % por línea y 88 % con campo (anchos supuestos); un giro
  equivocado justo después del pasillo que une se detecta 25/60 por línea y 60/60 con campo.
  Medir los anchos (`anchos_central_PLANTILLA.json` + `poner_anchos.py`) activa el campo.

## Estación UNI: letreros confirmados con video (8/12/2026)

Los 6 letreros de embarque (nombre y líneas) y su orden coinciden con el mapa. Cuadros y
detalle en `datos/letreros-uni/` (sirven también para probar el OCR sin ir a la estación).

## Anchos medidos con wincha (10/12/2026)

Fotos con la medida marcada en `datos/medidas-2026-12-10/`. Se aplican con `poner_anchos.py`
(`anchos_uni.json`, `anchos_central.json`) y se copiaron a las 3 copias del mapa (repo, app, Pi).

| Estación | Tramo | Ancho |
|---|---|---|
| UNI | Andén (de las puertas de embarque a la reja) | 4,25 m (antes 3 m supuestos) |
| UNI | Los 2 tramos sin techo: entre Embarque Sur 1 y Embarque Norte 2, y entre Embarque Sur 2 y Embarque Norte 1 | 3,69 m |
| UNI | Ramas pasillo → puerta | 1,5 m (sin cambio) |
| Central | Andén norte | 4,38 m |
| Central | Andén sur (medido en el Embarque Sur 6) | 4,50 m |
| Central | Entradas y salidas (molinetes) | 5,80 m |
| Central | Las dos curvas, el pasillo que une norte y sur y los tramos de Norte 5 | 4,38 m **provisional** (no medido) |

Con esto la Central también se guía por campo. El núcleo usa el eje del pasillo como referencia
de rumbo en pasillos de hasta 5 m (antes 4 m), para que los andenes de 4,25 y 4,38 m la sigan dando;
las entradas (5,8 m) se tratan como hall.

Columnas de la Central: a lo largo de los andenes se repite el patrón 5,80 m, 5,20 m y luego las
2 puertas del embarque (entrada y salida). En el andén norte: `*__*__***__***__*` (* columna,
_ puerta). Las losetas del piso miden 60 cm.

Puertas de cada embarque (Central): la primera mide ~4,5 losetas (2,7 m); a 10 losetas (6,0 m) de
su borde está la segunda, de 3 losetas (1,8 m). Un embarque ocupa ~10,5 m de andén.

**Falta medir:** el ancho de las dos curvas, y cuántas losetas hay entre dos letreros de embarque
seguidos (por ejemplo Norte 2 → Norte 3) para corregir la escala de la Central.

## Estación Central: orden corregido con el video (10/12/2026)

`ajustar_central_video.py` corrige el mapa armado con `preparar_central.py` (correrlo después y
luego volver a aplicar `anchos_central.json`). Croquis: `croquis_central.png`
(`dibujar_croquis.py`). Orden real, caminando desde Norte 1:

- Andén norte: Norte 1 → Salida → Norte 2 → Norte 3 → Salida → Norte 4 → Salida → **Norte 5**.
- Curva en U hasta el andén sur.
- Andén sur: Sur 6 → Salida → Sur 7 → Salida → Sur 8 → Salida → Sur 9 → Sur 10.
- Otra curva en U, en el extremo, vuelve a Norte 1. No hay cruce por el medio.

Cambios: Norte 5 pasó de la curva al pasillo norte; la Salida Norte 3 pasó a estar entre Norte 1 y
Norte 2; el paso al andén sur pasó al extremo (después de Norte 1) como una curva; las dos curvas
se dibujan como U. Las distancias a lo largo de los andenes siguen siendo las de las grabaciones.

## Estación UNI: dos entradas (10/12/2026)

La UNI tiene accesos en los dos extremos. El mapa tenía solo la entrada del extremo de Norte 3, así
que quien entraba por el extremo de Sur 3 recibía izquierda/derecha al revés. Se agregó
`Entrada sur de la estación` (unida al Pasillo 13, 5,4 m después, igual que la entrada norte) y la
app elige la entrada más cercana al GPS al tocar «Guíame al andén» (auraEstaciones.elegirEntrada).
Las entradas llevan `lat`/`lng` en el mapa: la norte es el GPS del centro UNI; **la sur es estimada**
(~87 m al sur): conviene anotar el GPS real parada en la entrada sur y corregirlo.
Si se regenera el mapa de la UNI con `preparar_mapa.py`, hay que volver a agregar este punto.
