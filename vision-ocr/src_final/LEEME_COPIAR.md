# vision-ocr · src_final (10/12/2026)

Esta carpeta es **todo lo que va en la Raspberry** (`~/orienta`), ya actualizado.
Copia **todos** los archivos de aquí a `~/orienta` (reemplazando los que ya están) y
reinicia el servicio. El modelo `best.pt` no está aquí: ya lo tienes en la Raspberry
(está en `vision-ocr/modelos/best.pt`).

## Qué cambió respecto de lo que tenía la Raspberry

| Archivo | Cambio |
|---|---|
| `aura_mapas.json` | **Mapa nuevo.** UNI: anchos medidos (andén 4,25 m, 2 tramos sin techo de 3,69 m) y **entrada sur**. Central: orden real del video (Norte 5 en el pasillo norte, Salida Norte 3 entre Norte 1 y 2, curvas en U en los dos extremos), anchos (norte 4,38 m, sur 4,50 m, salidas 5,80 m). Es el mismo archivo que usa la app. |
| `mapa_puntos.py` | Las **entradas** («Entrada sur de la estación») y las **curvas** del mapa («Curva, lado sur», «Curva del extremo…») ya no se toman como letreros: no hay ningún letrero con esos nombres y solo confundían al OCR. |
| Los demás | Sin cambios (`orienta_vision_ble.py` es la v2.3 del 23/11, con la grabación de Gustavo). |

## Copiar (desde la laptop, en PowerShell)

Cambia `IP_DE_LA_PI` por la IP de la Raspberry (o su nombre, p. ej. `orienta-pi.local`):

```powershell
scp D:\AURA_BIODISI\vision-ocr\src_final\* pi@IP_DE_LA_PI:~/orienta/
ssh pi@IP_DE_LA_PI "sudo systemctl restart orienta-vision && systemctl --no-pager --lines=5 status orienta-vision"
```

Con memoria USB: copia la carpeta, y en la Raspberry `cp /media/pi/USB/src_final/* ~/orienta/`
y luego `sudo systemctl restart orienta-vision`.

## Probar en la Raspberry (opcional)

```bash
cd ~/orienta && python3 prueba_mapa_puntos.py ~/orienta
```
Debe terminar en «todo bien».

## Pendiente de decidir

`orienta_vision_ble.py` tiene `GRABAR_SIEMPRE = True`: graba video de la cámara en
`~/orienta/grabaciones` (archivos de 5 min). Sirve para mejorar la visión, pero para la versión
que usen las personas conviene ponerlo en `False` (la política de privacidad de la app dice que
la cámara solo envía lo que detectó; no menciona videos guardados).
