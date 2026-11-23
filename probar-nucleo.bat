@echo off
REM Pruebas del nucleo AURA (Kotlin). Gradle descarga solo el JDK 21 la primera vez.
cd /d "%~dp0aura-algoritmo\aura-algoritmo"
set LOG=%~dp0registro-nucleo.txt
echo ==== %date% %time% inicio > "%LOG%"
call gradlew.bat :nucleo:test --console=plain >> "%LOG%" 2>&1
echo ==== nucleo codigo %ERRORLEVEL% >> "%LOG%"
echo ==== %date% %time% FIN >> "%LOG%"
