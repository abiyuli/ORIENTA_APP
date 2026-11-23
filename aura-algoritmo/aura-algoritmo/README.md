# AURA — algoritmo de geolocalización indoor + outdoor + rutas

Librería extraída del APK de mapeo para usarla en la **aplicación real** de AURA.
Contiene todo el algoritmo — sensores, fusión, PDR, eje Z, GNSS, geofencing,
cálculo de ruta con indicaciones — y un **orquestador** que es lo único con lo
que tiene que hablar el frontend.

```
aura-algoritmo/
├── nucleo/     Kotlin puro (sin Android). Todo el algoritmo. Se prueba en la PC.
├── android/    Adaptadores de sensores/GPS/voz + AuraOrquestador (para el frontend).
└── ejemplos/   Mapa de ejemplo y el contrato JSON con salidas reales.
```

La app de mapeo (`../android`) usa **esta misma librería**: los mapas se graban
con exactamente el mismo código con que después se recorren.

---

## 1. Qué archivo hace qué

Origen: **APK** = extraído tal cual del APK de mapeo · **APK+** = extraído y
corregido · **nuevo** = no existía.

### `nucleo/` — el algoritmo (paquete `pe.pucp.aura.algoritmo`)

| Archivo | Qué hace | Origen |
|---|---|---|
| `comun/AngleMath.kt` | Aritmética de ángulos (0–360, diferencia por el camino corto) | APK |
| `comun/Vector3.kt` | Vector 3D, producto escalar/vectorial, proyección | APK+ |
| `comun/Posicion.kt` | Posición (x, y, z) relativa al origen de la zona | APK |
| **Indoor** | | |
| `indoor/MotorInercial.kt` | **Pipeline completo**: muestra de sensores → posición (x,y,z) y piso. Lo usan mapeo y navegación | nuevo |
| `indoor/HeadingFusion.kt` | Rumbo: compás con inclinación + giroscopio + PI + complementario + τ adaptativo | APK+ |
| `indoor/SesgoGiroscopio.kt` | Aprende el sesgo del giroscopio estando quieto | nuevo |
| `indoor/PerturbacionMagnetica.kt` | Detecta campo deformado (torniquetes, vigas) para ignorar el compás | nuevo |
| `indoor/StepDetector.kt` | Pasos por umbral con histéresis + longitud de Weinberg | APK |
| `indoor/CalibradorZancada.kt` | Aprende la zancada **de cada usuario** contra el mapa | nuevo |
| `indoor/PdrTracker.kt` | Acumula la posición paso a paso; piso; anclajes | APK+ |
| `indoor/AltitudeFusion.kt` | Eje Z continuo: Kalman barómetro + aceleración vertical + ZUPT | APK+ |
| `indoor/LevelDetector.kt` | `evento_nivel` (2 m sostenidos 1.5 s) y respaldo sin barómetro | APK |
| **Outdoor** | | |
| `outdoor/Geo.kt` | Haversine, rumbo, plano tangente, muestreo adaptativo 10/3/1 s | APK |
| `outdoor/EstimadorCoordenada.kt` | Coordenada de un establecimiento promediando lecturas GNSS | APK |
| `outdoor/MonitorTrayecto.kt` | Geofencing 300 m / 50 m con histéresis y filtro por precisión | APK |
| **Mapa** | | |
| `mapa/Mapa.kt` | Modelo del `aura_mapas.json` (esquema **sin cambios**) | APK |
| `mapa/Dijkstra.kt` | Camino mínimo sobre el grafo de una zona | APK |
| `mapa/PointMatcher.kt` | "¿Ya hay un punto aquí?" / punto más cercano | APK |
| `mapa/CorreccionEspejo.kt` | Convierte mapas grabados con la versión anterior (ver §6) | nuevo |
| **Ruta** | | |
| `ruta/PlanificadorRuta.kt` | Ruta entre dos puntos, o **desde donde está el usuario** | nuevo |
| `ruta/GeneradorIndicaciones.kt` | Indicaciones en castellano: giros, posición horaria, escaleras | nuevo |
| `ruta/SeguidorRuta.kt` | Guía en vivo: progreso, avisos, desvío, llegada, corrección XY | nuevo |
| `ruta/RutaCalculada.kt` | La ruta tal como la recibe el frontend | nuevo |
| **Navegación** | | |
| `navegacion/NavegadorIndoor.kt` | Une motor + mapa + planificador + seguidor | nuevo |
| `navegacion/ContratoFrontend.kt` | **Contrato con el frontend**: solicitud, estado, eventos (JSON) | nuevo |
| **Navegación por campo** (Estación Central) | | |
| `campo/CorredorZona.kt` | Área caminable por piso: cada conexión es una cápsula de su `ancho`; escaleras y ascensores como portales | nuevo (17/11) |
| `campo/CampoGeodesico.kt` | Distancia caminable al destino T(p) por Fast Marching y rumbo que más acerca (−∇T) | nuevo (17/11) |
| `campo/DetectorProgreso.kt` | Desvío = pérdida de progreso (CUSUM); estados en ruta / dudoso / desviado | nuevo (17/11) |
| `campo/GuiaCampo.kt` | Une lo anterior para una zona; frase de reorientación | nuevo (17/11) |

### `android/` — plataforma (paquete `pe.pucp.aura.algoritmo.android`)

| Archivo | Qué hace | Origen |
|---|---|---|
| **`AuraOrquestador.kt`** | **El archivo orquesta**: lo único que usa el frontend | nuevo |
| `sensores/SensorService.kt` | `SensorManager` → muestras para el motor; barómetro filtrado | APK+ |
| `sensores/LocationService.kt` | GPS multi-proveedor, captura promediada | APK |
| `sensores/Voz.kt` | Texto a voz del sistema (es-PE) | APK |
| `sensores/ServicioTrayecto.kt` | Servicio en primer plano: GPS con la pantalla apagada | APK |
| `outdoor/MonitorExterior.kt` | Monitoreo de trayecto con muestreo adaptativo | APK+ |
| `src/main/AndroidManifest.xml` | Permisos y servicio (se fusionan solos en la app) | nuevo |

---

## 2. Cómo fluye todo

```
 Sensores ──► SensorService ──► MotorInercial ──► NavegadorIndoor ──► AuraOrquestador ──► FRONTEND
 (50 Hz)                        rumbo, pasos,     ruta, avisos,       estado (StateFlow, ~10 Hz)
                                x, y, z, piso     desvíos, llegada    eventos (SharedFlow)
                                      ▲                 │
                                      └── corrección ───┘   (map-matching y esquinas)

 GNSS ──► LocationService ──► MonitorExterior (300 m / 50 m) ─────────────┘
```

---

## 3. Integrarlo en la app real

### 3.1 Gradle

Con la carpeta `aura-algoritmo` junto al proyecto de la app, en su
`settings.gradle.kts`:

```kotlin
include(":nucleo")
project(":nucleo").projectDir = file("../aura-algoritmo/nucleo")
include(":aura-android")
project(":aura-android").projectDir = file("../aura-algoritmo/android")
```

y en el `build.gradle.kts` de la app: `implementation(project(":aura-android"))`.
Las versiones de plugins van una sola vez en el `build.gradle.kts` raíz (ver el de
esta carpeta o el de `../android`). También se puede usar el `.aar` compilado
(`./gradlew :aura-android:assembleRelease`).

### 3.2 Uso mínimo

```kotlin
val aura = AuraOrquestador(context)

// Permisos: pedir aura.permisosNecesarios() con ActivityResultContracts.
aura.cargarMapa(jsonDelMapa)              // el aura_mapas.json exportado
aura.iniciarSensores()

// Lo que el frontend ofrece para elegir:
val opciones: OpcionesMapa = aura.opciones()   // centros → zonas → puntos

// Lo que el usuario eligió:
aura.solicitarRuta(SolicitudRuta(
    centroId = "ct_uni", zonaId = "zn_ingreso",
    origenId = "pt_entrada",       // null = desde donde está ahora
    destinoId = "pt_anden_n",
    navegar = true,                // false = sólo vista previa
))

// Pintar:
aura.estado.collect { e -> /* e.interior.siguienteIndicacion, e.interior.ruta, ... */ }
// Reaccionar (vibrar, mostrar diálogo). La voz ya la pone el orquestador:
aura.eventos.collect { ev -> if (ev is EventoAura.SolicitarAsistencia) mostrarAyuda() }
```

Otras llamadas: `iniciarEn(puntoId)` (el usuario está en un punto),
`confirmarPosicion(puntoId)` ("estoy aquí", corrige la deriva),
`confirmarPosicionPorLetrero(puntoId, distanciaM = 3.0)` (un letrero leído desde
unos `distanciaM` metros: corrige sólo el avance, no calibra la zancada ni habla;
devuelve `true` si se aplicó), `cancelarNavegacion()`, `repetirIndicacion()`, `iniciarTrayectoExterior(centroId)`,
`confirmarIngreso(centroId, zonaId, entradaId)`, `medirCoordenada()`,
`factorZancada()` / `restaurarFactorZancada()` (guardarlo por usuario), `liberar()`.

Registro de campo (T7): `aura.registrador = { linea -> ... }` recibe cada línea
NDJSON (muestras antes de `procesarMuestra`, altitud, pasos de hardware, eventos y
acciones del frontend; formato en `nucleo/.../registro/FormatoRegistro.kt`). Se
llama en el hilo de sensores con el cerrojo tomado: solo encolar y escribir en
otro hilo. `registrarMarca(puntoId, nota)` («Marcar puerta»),
`registrarVoz(prioridad, texto, resultado)` y `registrarMeta(...)` agregan las
líneas que vienen de la app. En la PC, `ReproductorRegistroTest` lo reproduce con
`AURA_REGISTRO=<archivo>` (y opcional `AURA_REGISTRO_MAPA=<mapa>`).

Si el frontend **no es Kotlin** (React Native, Flutter, WebView): usar
`opcionesJson()`, `solicitarRutaJson(json)`, `estadoJson()` y `EventoAura.aJson()`.

### 3.3 Selección de puntos (plantilla)

Como todavía no está definido cómo elegirá el usuario (lista, voz, cámara que lee
señalética…), la selección se reduce a un contrato fijo:

1. el frontend lee `OpcionesMapa` y presenta los puntos como quiera;
2. devuelve lo elegido como `SolicitudRuta` (ids del JSON del mapa);
3. recibe `RespuestaRuta` (ruta o motivo del error) y, si `navegar = true`,
   la guía por `estado` + `eventos`.

Cambiar la interfaz de selección no toca el algoritmo.

### 3.4 Del bus a la estación (outdoor → indoor)

La máquina de tres estados del documento indoor ("en ruta → aproximándose →
confirmado dentro") es el `ModoAura` del estado:

```
iniciarTrayectoExterior("ct_uni")   → EXTERIOR     (voz a 300 m y a 50 m)
   …alerta de llegada…              → APROXIMANDO
confirmarIngreso("ct_uni", "zn_ingreso", "pt_entrada") → INTERIOR  (GNSS off, PDR on)
```

---

## 4. El contrato, con salidas reales

`ejemplos/contrato/` tiene lo que produce el algoritmo sobre
`ejemplos/aura_mapas_ejemplo.json` (una estación con dos andenes a elegir):

| Archivo | Qué es |
|---|---|
| `1_opciones_para_elegir.json` | `OpcionesMapa`: lo que el frontend ofrece |
| `2_solicitud_ruta.json` | `SolicitudRuta`: lo que el frontend manda |
| `3_respuesta_ruta.json` | `RespuestaRuta` con la ruta, tramos e indicaciones |
| `3b_respuesta_sin_ruta.json` | `RespuestaRuta` de error |
| `4_estado_durante_la_guia.json` | `EstadoAura` a mitad del recorrido |
| `5_eventos.json` | Los `EventoAura` de un recorrido completo hasta llegar |

Las indicaciones de la ruta de ejemplo (entrada → andén norte):

```
0. Camina de frente 20 metros hasta Torniquetes.
1. Gira a la derecha (a las 3) y camina 22 metros hasta Pie de la escalera.
2. Gira a la izquierda (a las 9) y sube un piso hasta Llegada de la escalera.
3. Sigue 14 metros hacia el norte hasta Andén dirección norte.
4. Has llegado a Andén dirección norte.
```

Cada indicación trae además `tipo`, `giroGrados`, `reloj` (posición horaria, la
convención de orientación y movilidad), `cardinal`, `distanciaM` y `enM`, para
que el frontend las presente como quiera (texto, voz, vibración).

---

## 5. Mejoras de precisión en X e Y

Medidas en simulación (ver `PrecisionXYTest`, `RutaTest`, `NavegacionTest`):

| Cambio | Problema que resuelve |
|---|---|
| Compás en los ejes reales de Android | **Estaba espejado**: al norte daba 270°, al este 180° (ver §6). |
| Compás robusto de plano a vertical | Con el teléfono vertical frente a la cara el rumbo era indefinido. |
| Guiñada = giroscopio proyectado sobre la gravedad | Con el teléfono a 45°, un giro de 90° se medía como 64°; en vertical, no se veía. |
| Pesos del complementario en el orden correcto | El compás pesaba 83 % y no 17 % (error del documento): el rumbo era el compás crudo. |
| PI en forma de tasa (Mahony, ref. [5] del documento) | Borraba el 80 % del error de golpe cada 0.2 s. |
| Campo deformado ⇒ se ignora el compás | Un torniquete torcía el rumbo ~28° en 2 s; ahora se mantiene con el giroscopio. |
| Sesgo del giroscopio aprendido en reposo | 0.5 °/s de sesgo son 30° por minuto sin corregir. |
| Zancada calibrada por usuario | Quien recorre el mapa no es quien lo hizo: 15 % de zancada = 3 m en 20 m. |
| Map-matching lateral en el pasillo | 3° de sesgo de rumbo = 1.6 m de desvío en 30 m. |
| Esquinas como referencia de posición | Corrige el error *a lo largo* del pasillo (el de la zancada) en cada giro. |

**Evaluado y no cambiado:** filtrar la señal del detector de pasos (el documento
lo sugiere). En simulación rompía la detección con marcha suave — el filtrado
suaviza también los valles y el detector deja de re-armarse (contó 1 paso de 20).
Arreglarlo exige umbrales adaptativos calibrados con registros reales de marcha;
como el conteo actual funciona bien, `StepDetector` quedó igual al del APK.

---

## 5.1 Navegación por campo (desde el 17/11/2026)

Se activa sola en las zonas cuyo mapa trae `ancho` en las conexiones
(`poner_anchos.py` o `preparar_mapa.py --ancho-pasillo`); en las demás todo
sigue como antes (`NavegadorIndoor.Config(campo = GuiaCampo.Config(modo = ...))`).

| Con campo | Antes |
|---|---|
| Desvío = no avanzar hacia el destino (CUSUM, κ = 0.3, h = 5 m) | Desvío = más de 4 m de la línea durante 4 pasos |
| Un aviso: «Te alejaste del camino. Gira a la derecha.» y la ruta se rehace en silencio | «Te saliste de la ruta. Recalculando.» + la indicación de inicio |
| Cortar camino en un hall o tomar otro pasillo válido no es desvío | Cualquier separación de la línea lo era |
| Referencia de rumbo = eje del pasillo donde está (no en halls) | Tramo de la ruta |
| La posición estimada no atraviesa paredes | — |

Nuevo en el contrato: `EstadoNavegacion.confianza`, `campoActivo`,
`distanciaCaminableM`, `perdidaProgresoM`, `rumboSugerido`. Nuevo en el
navegador: `confirmarPosicionPorLetrero(puntoId, distanciaM)` (corrige sólo el
avance y no calibra la zancada) y `Config.recalculoSilencioso`. En el
orquestador: `AuraOrquestador.confirmarPosicionPorLetrero(puntoId, distanciaM)`;
la app pasa `recalculoSilencioso = true` con
`AuraOrquestador.Config(navegador = NavegadorIndoor.Config(recalculoSilencioso = true))`.

---

## 6. Mapas grabados con la versión anterior — importante

El compás de la versión anterior devolvía exactamente `270° − rumbo real` (a
cualquier inclinación). Como mapeo y sensado usaban el mismo rumbo, todo era
coherente entre sí — por eso "funcionaba" — pero **el mapa salía como imagen
especular** del real. Las distancias estaban bien; lo que falla es la
izquierda/derecha de las indicaciones, que antes no existían.

- Zonas mapeadas con la fuente de rumbo **"Pipeline del proyecto"** (la
  predeterminada): están espejadas. Se convierten sin volver a caminarlas con
  `CorreccionEspejo` (`x' = −y, y' = −x`), o desde la app de mapeo: pestaña
  **Exportar → "Corregir espejo de todas las zonas"**.
- Zonas mapeadas con **"Referencia de Android"**: estaban bien, no convertir.
- Para comprobarlo: dibujar la zona (pestaña Rutas) y compararla con el plano.
- Aplicar la corrección dos veces la deshace.

---

## 7. Compilar y probar

Requiere JDK 17+ (el de Android Studio sirve) y el SDK de Android en `local.properties`.

```bash
./gradlew :nucleo:test                  # 137 pruebas en la JVM, sin teléfono
./gradlew :aura-android:assembleRelease # android/build/outputs/aar/aura-android-release.aar
```

La app de mapeo (`../android`) tiene una pestaña **Navegar** que usa
`AuraOrquestador` exactamente como lo hará el frontend real; sirve para probar
rutas e indicaciones en el teléfono y como ejemplo de integración
(`../android/app/src/main/kotlin/pe/pucp/aura/mapeo/ui/NavegarScreen.kt`,
copiada en `ejemplos/EjemploFrontendCompose.kt`).

---

## 8. Pendiente de validar en campo

Todo lo anterior está probado en simulación, no en la estación. Lo primero que
conviene comprobar con el teléfono en la mano:

1. **Rumbo:** en Mapeo, "θ_r pipeline" y "Referencia de Android" deben coincidir
   (±10°) girando sobre uno mismo. Antes iban en sentidos opuestos.
2. **Indicaciones:** en Navegar, que "gira a la derecha" sea a la derecha.
3. **Esquinas:** doblar en una esquina del mapa y ver el evento "Posición
   corregida en …" y el factor de zancada moverse hacia el propio.
4. **Umbrales** (desvío 4 m, corredor 1.5 m, aviso a 3 m): son estimaciones
   razonables; están en `SeguidorRuta.Config` para ajustarlos con datos reales.
