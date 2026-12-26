@echo off
chcp 65001 >nul
setlocal EnableExtensions

set "EXT_NAME=SSUB"
set "EXT_FOLDER=com_ssub_cep"
set "TARGET_DIR=C:\Program Files (x86)\Common Files\Adobe\CEP\extensions\%EXT_FOLDER%"
set "SCRIPT_DIR=%~dp0"
set "SILENT=0"
if /I "%~1"=="/silent" set "SILENT=1"
if /I "%~1"=="-s" set "SILENT=1"

:: Auto-elevate to Administrator if needed
net session >nul 2>&1
if %errorlevel% neq 0 (
    echo [SSUB] Запрос прав администратора...
    if "%SILENT%"=="1" (
        powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -ArgumentList '/silent' -Verb RunAs"
    ) else (
        powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
    )
    exit /b
)

:: Detect source folder containing CSXS\manifest.xml
set "SRC_DIR="
if exist "%SCRIPT_DIR%CSXS\manifest.xml" (
    set "SRC_DIR=%SCRIPT_DIR%"
) else if exist "%SCRIPT_DIR%%EXT_FOLDER%\CSXS\manifest.xml" (
    set "SRC_DIR=%SCRIPT_DIR%%EXT_FOLDER%\"
)

if "%SILENT%"=="1" goto :do_install

cls
echo ================================================================
echo   %EXT_NAME% — Установщик плагина для Adobe After Effects
echo   Made with AI  ^|  MIT License
echo ================================================================
echo.
if defined SRC_DIR (
    echo   Найден пакет: %SRC_DIR%
) else (
    echo   [!] Папка %EXT_FOLDER% с CSXS\manifest.xml не найдена рядом.
)
echo   Целевая папка: %TARGET_DIR%
echo.
echo   [1] Установить / обновить %EXT_NAME% + включить PlayerDebugMode
echo   [2] Удалить %EXT_NAME% (модели Whisper останутся)
echo   [3] Только включить PlayerDebugMode
echo   [0] Выход
echo.
set /p "CHOICE=Выберите действие [1]: "
if "%CHOICE%"=="" set "CHOICE=1"
if "%CHOICE%"=="1" goto :do_install
if "%CHOICE%"=="2" goto :do_uninstall
if "%CHOICE%"=="3" goto :do_debug_only
if "%CHOICE%"=="0" exit /b 0
goto :do_install

:do_debug_only
call :enable_debug
echo.
echo [OK] PlayerDebugMode включён для CSXS.9 - CSXS.15.
echo Перезапустите After Effects.
echo.
pause
exit /b 0

:do_uninstall
echo.
echo [SSUB] Удаление %TARGET_DIR%...
if exist "%TARGET_DIR%" (
    rmdir /s /q "%TARGET_DIR%"
    echo [OK] Плагин удалён. Кэш Whisper в %%APPDATA%%\KineticTypeCEP\engine сохранён.
) else (
    echo [i] Папка плагина не найдена — нечего удалять.
)
echo.
pause
exit /b 0

:do_install
echo.
if not defined SRC_DIR (
    echo [ОШИБКА] Не найдена папка %EXT_FOLDER% или файл CSXS\manifest.xml.
    echo Распакуйте весь архив SSUB_v*.zip и запустите install_ssub.bat из него.
    echo.
    if "%SILENT%"=="0" pause
    exit /b 1
)

call :enable_debug

echo [SSUB] Копирование файлов плагина...
if exist "%TARGET_DIR%" rmdir /s /q "%TARGET_DIR%"
mkdir "%TARGET_DIR%" >nul 2>&1
xcopy "%SRC_DIR%*" "%TARGET_DIR%\" /E /I /Y /Q >nul
if %errorlevel% neq 0 (
    echo [ОШИБКА] Не удалось скопировать файлы. Закройте After Effects и повторите попытку.
    echo.
    if "%SILENT%"=="0" pause
    exit /b 1
)

echo [OK] %EXT_NAME% успешно установлен!
echo [OK] Путь: %TARGET_DIR%
echo [OK] PlayerDebugMode включён для CSXS.9 - CSXS.15.
echo.
echo Дальнейшие шаги:
echo   1. Перезапустите Adobe After Effects.
echo   2. Откройте: Window ^> Extensions ^> %EXT_NAME%
echo   3. На вкладке "Авто" нажмите "Скачать движок" при первом запуске.
echo.
if "%SILENT%"=="0" pause
exit /b 0

:enable_debug
echo [SSUB] Включение PlayerDebugMode...
for %%V in (9 10 11 12 13 14 15) do (
    reg add "HKCU\Software\Adobe\CSXS.%%V" /t REG_SZ /v PlayerDebugMode /d 1 /f >nul 2>&1
)
exit /b 0
