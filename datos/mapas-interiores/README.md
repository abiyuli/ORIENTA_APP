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
