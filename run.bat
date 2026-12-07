@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion
cd /d "%~dp0"

:menu
cls
echo ============================================================
echo   Авиакомпонент — Игра «Директор предприятия» (Меню запуска)
echo ============================================================
echo.
echo   1. Пересобрать FactSymUILocal и запустить игру + Рынок заказов (:3477)
echo   2. Быстрый запуск игры БЕЗ пересборки UI (:3477)
echo   3. Только пересобрать FactSymUILocal (lint + build)
echo   4. Dev-режим FactSymUILocal (API :3479 + Vite :3477 в двух окнах)
echo   5. Запустить старый UI (SIM/ui/dist) + API (:3477)
echo   6. Пересобрать OpenAPI и клиентские типы (SIM)
echo   7. Прогнать все тесты и валидацию (SIM + SIM/ui + FactSymUILocal + OpenSpec)
echo   0. Выход
echo.
set /p choice=Выберите вариант [0-7]: 

if "%choice%"=="1" goto opt1
if "%choice%"=="2" goto opt2
if "%choice%"=="3" goto opt3
if "%choice%"=="4" goto opt4
if "%choice%"=="5" goto opt5
if "%choice%"=="6" goto opt6
if "%choice%"=="7" goto opt7
if "%choice%"=="0" goto end
echo.
echo Неверный выбор: %choice%
timeout /t 2 >nul
goto menu

:opt1
echo.
echo [1/2] Проверка типов и сборка FactSymUILocal...
call npm --prefix FactSymUILocal run lint
if errorlevel 1 goto fail
call npm --prefix FactSymUILocal run build
if errorlevel 1 goto fail
echo.
echo [2/2] Запуск сервера API + FactSymUILocal на http://127.0.0.1:3477/ ...
call npm --prefix SIM run api:dist
goto done

:opt2
echo.
echo Запуск сервера API + FactSymUILocal (без пересборки) на http://127.0.0.1:3477/ ...
call npm --prefix SIM run api:dist
goto done

:opt3
echo.
echo Проверка типов и сборка FactSymUILocal...
call npm --prefix FactSymUILocal run lint
if errorlevel 1 goto fail
call npm --prefix FactSymUILocal run build
if errorlevel 1 goto fail
echo.
echo Сборка FactSymUILocal завершена успешно.
pause
goto menu

:opt4
echo.
echo Запуск dev-режима в двух окнах:
echo  - API:  http://127.0.0.1:3479/v1
echo  - Vite: http://127.0.0.1:3477/ (проксирует /v1 на 3479)
start "AviaComponent API (:3479)" cmd /k "cd /d %~dp0SIM && npm run api:ui"
start "FactSymUILocal Vite (:3477)" cmd /k "cd /d %~dp0FactSymUILocal && npm run dev"
echo.
echo Окна запущены.
pause
goto menu

:opt5
echo.
echo Запуск старого UI (SIM\ui\dist) + API на http://127.0.0.1:3477/ ...
set "SIM_UI_DIST=%~dp0SIM\ui\dist"
call npm --prefix SIM run api:dist
set "SIM_UI_DIST="
goto done

:opt6
echo.
echo Пересборка OpenAPI и клиентских типов...
call npm --prefix SIM run openapi
if errorlevel 1 goto fail
call npm --prefix SIM run api-client
if errorlevel 1 goto fail
echo.
echo OpenAPI и типы клиента обновлены.
pause
goto menu

:opt7
echo.
echo [1/4] Тесты SIM...
call npm --prefix SIM test
if errorlevel 1 goto fail
echo.
echo [2/4] Тесты SIM/ui...
call npm --prefix SIM\ui test
if errorlevel 1 goto fail
echo.
echo [3/4] Проверка типов FactSymUILocal...
call npm --prefix FactSymUILocal run lint
if errorlevel 1 goto fail
echo.
echo [4/4] Валидация OpenSpec...
call openspec validate --all --strict
if errorlevel 1 goto fail
echo.
echo Все проверки пройдены успешно!
pause
goto menu

:fail
echo.
echo ОШИБКА: команда завершилась с кодом %errorlevel%.
pause
goto menu

:done
echo.
pause
goto menu

:end
endlocal
exit /b 0