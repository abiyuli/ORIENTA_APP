# Letreros de la Estación UNI (video del 8/12/2026)

Cuadros sacados del video `UNI_video.mp4` (2 min, 478x850, recorrido por el pasillo).
Sirven para probar el OCR de la Raspberry sin ir a la estación y como evidencia de los
nombres y líneas del mapa. El número final del archivo (`t12s`) es el segundo del video.

Orden en que aparecen al caminar el pasillo: Norte 3 → Sur 1 → Norte 2 → Sur 2 → Norte 1 → Sur 3.

| Letrero (texto real) | Líneas en el letrero | En el mapa (`zn_grmw0xnh5q_rev`) |
|---|---|---|
| Embarque Norte 3 · North boarding 3 | 5, 8 | Embarque Norte 3 (5, 8) ✔ |
| Embarque Sur 1 · South boarding 1 | A | Embarque Sur 1 (Línea A) ✔ |
| Embarque Norte 2 · North boarding 2 | B | Embarque Norte 2 (Línea B) ✔ |
| Embarque Sur 2 · South boarding 2 | B | Embarque Sur 2 (Línea B) ✔ |
| Embarque Norte 1 · North boarding 1 | A | Embarque Norte 1 (Línea A) ✔ |
| Embarque Sur 3 · South boarding 3 | 5, 8, 9 | Embarque Sur 3 (5, 8, 9) ✔ |

Los 6 embarques, sus líneas y el orden coinciden con el mapa: no hubo que cambiar nada.
Letreros direccionales vistos: «Embarques Sur 2 y 3 ↑», «Embarques Norte 1 y 2 ↑» y
«Salida · Av. Túpac Amaru». El subtítulo en inglés («North/South boarding») ya lo ignora
`vision-ocr/src/ocr_senaletica.py`.

El video NO sirve para medir distancias (no hay escala ni pasos); para eso sigue haciendo
falta la wincha.
