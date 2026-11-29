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
- **«Pasillo Sur a Norte»** (recorrido «Sur», a mitad del andén sur): ¿cruza al andén norte?
- **Anchos:** sin `ancho` la guía es por línea. En la simulación con esta zona
  (`CorreccionRumboTest`, «recorrido con el mapa real de la Central», 60 recorridos): llegadas
  con el teléfono girado 20° = 80 % por línea y 88 % con campo (anchos supuestos); un giro
  equivocado justo después del pasillo que une se detecta 25/60 por línea y 60/60 con campo.
  Medir los anchos (`anchos_central_PLANTILLA.json` + `poner_anchos.py`) activa el campo.
