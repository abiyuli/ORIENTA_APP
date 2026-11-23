@echo off
REM Pruebas y compilacion de ORIENTA. Resultado en registro-compilacion.txt
REM Saca DOS apps del mismo codigo:
REM   ORIENTA-final.apk        -> app para las personas usuarias (sin calibracion)
REM   ORIENTA-calibracion.apk  -> app de pruebas ("ORIENTA Calibracion"), se instala aparte
cd /d "%~dp0"
set LOG=%~dp0registro-compilacion.txt
echo ==== %date% %time% inicio > "%LOG%"

echo ==== 1/4 AURA nucleo: gradle test >> "%LOG%"
pushd aura-algoritmo\aura-algoritmo
call gradlew.bat :nucleo:test --console=plain >> "%LOG%" 2>&1
echo ==== nucleo codigo %ERRORLEVEL% >> "%LOG%"
popd

echo ==== 2/4 App: jest >> "%LOG%"
pushd orienta-app
call npx jest --ci --forceExit >> "%LOG%" 2>&1
echo ==== jest codigo %ERRORLEVEL% >> "%LOG%"

pushd android
REM Cierra los Gradle que quedaron abiertos: si no, Windows bloquea classes.dex
REM ("El proceso no tiene acceso al archivo...") y el APK final falla.
call gradlew.bat --stop >> "%LOG%" 2>&1
echo ==== 3/4 APK FINAL >> "%LOG%"
if exist app\build\generated\assets\react rmdir /s /q app\build\generated\assets\react
if exist app\build\generated\res\react rmdir /s /q app\build\generated\res\react
set EXPO_PUBLIC_EDICION=final
call gradlew.bat app:assembleRelease -PreactNativeArchitectures=arm64-v8a --console=plain >> "%LOG%" 2>&1
set ERR_FINAL=%ERRORLEVEL%
echo ==== apk final codigo %ERR_FINAL% >> "%LOG%"
REM Solo se copia si compilo bien; si no, se borra el viejo para no confundirlo.
if "%ERR_FINAL%"=="0" (copy /y app\build\outputs\apk\release\app-release.apk "%~dp0ORIENTA-final.apk" >> "%LOG%") else (if exist "%~dp0ORIENTA-final.apk" del "%~dp0ORIENTA-final.apk" & echo ==== ORIENTA-final.apk NO se genero: revisar el error arriba >> "%LOG%")

echo ==== 4/4 APK CALIBRACION >> "%LOG%"
if exist app\build\generated\assets\react rmdir /s /q app\build\generated\assets\react
if exist app\build\generated\res\react rmdir /s /q app\build\generated\res\react
set EXPO_PUBLIC_EDICION=calibracion
call gradlew.bat app:assembleRelease -PreactNativeArchitectures=arm64-v8a -Pedicion=calibracion --console=plain >> "%LOG%" 2>&1
set ERR_CAL=%ERRORLEVEL%
echo ==== apk calibracion codigo %ERR_CAL% >> "%LOG%"
if "%ERR_CAL%"=="0" (copy /y app\build\outputs\apk\release\app-release.apk "%~dp0ORIENTA-calibracion.apk" >> "%LOG%") else (if exist "%~dp0ORIENTA-calibracion.apk" del "%~dp0ORIENTA-calibracion.apk" & echo ==== ORIENTA-calibracion.apk NO se genero: revisar el error arriba >> "%LOG%")
popd
popd
echo ==== %date% %time% FIN >> "%LOG%"
