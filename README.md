# ORIENTA

App de navegación por voz para personas ciegas o con pérdida de campo visual
en el Metropolitano de Lima. Grupo Aura — Ingeniería Biomédica, PUCP.

## Qué hay en este repositorio

| Carpeta | Qué es | Tecnología |
|---|---|---|
| `orienta-app/` | La app del celular: estación más cercana, elegir destino, avisos de parada, guía al andén | React Native (Expo 57) + módulo nativo Kotlin |
| `aura-algoritmo/aura-algoritmo/` | Geolocalización: GPS exterior, pasos y rumbo dentro de la estación, rutas | Kotlin (la app lo compila directo desde aquí) |
| `vision-ocr/` | Procesamiento de imágenes / OCR (lectura de letreros) | Python (Raspberry Pi 5) |
| `orienta-api/` | API de rutas y estaciones (opcional) | Node.js |
| `datos/mapas-interiores/` | Exportaciones de la app de mapeo de estaciones | JSON |

> ⚠️ No muevas `aura-algoritmo/` ni cambies su nombre: la app lo busca en
> `../aura-algoritmo/aura-algoritmo` para compilarlo.

## Compilar la app (Android)

Requisitos: Node 18+, **JDK 17** (no más nuevo), Android Studio con SDK 36.

```powershell
cd orienta-app
npm install
cd android
.\gradlew.bat app:assembleRelease -PreactNativeArchitectures=arm64-v8a
# APK: android\app\build\outputs\apk\release\app-release.apk
```

- **No uses** `npx expo prebuild` / `npm run prebuild`: la carpeta `android/`
  está personalizada y versionada; `--clean` la borraría.
- **Firma:** sin la clave de ORIENTA el APK sale firmado con la clave de prueba
  (sirve para probar en tu celular, no para repartir). Ver
  `orienta-app/README.md` → "Firma".
- Pruebas: `cd orienta-app && npx jest`.

## Cómo trabajamos con Git

1. Antes de empezar: `git pull`.
2. Trabaja en una rama: `git switch -c tu-nombre/lo-que-haces`
   (ej. `leo/ocr-preprocesado`).
3. Guarda cambios seguido: `git add .` → `git commit -m "qué hiciste"`.
4. Súbela: `git push -u origin tu-rama` y abre un **Pull Request** en GitHub.
   Otra persona lo revisa antes de unirlo a `main`.
5. `main` siempre debe compilar.

**Nunca subas:** claves (`.jks`, `.keystore`), contraseñas, `.env`, APKs,
`node_modules`, modelos pesados ni fotos con personas. El `.gitignore` ya los
excluye; si `git status` muestra uno de esos, avisa antes de hacer commit.
