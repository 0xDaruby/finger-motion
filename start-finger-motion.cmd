@echo off
setlocal
cd /d "%~dp0"
node -e "fetch('http://127.0.0.1:4174/',{signal:AbortSignal.timeout(1200)}).then(r=>r.text()).then(html=>process.exit(html.includes('data-native')?0:1)).catch(()=>process.exit(1))"
if not errorlevel 1 (
  start "" http://127.0.0.1:4174/
  exit /b 0
)
if not exist ".venv\Scripts\python.exe" (
  py -3.12 -m venv .venv || goto fail
  ".venv\Scripts\python.exe" -m pip install --only-binary=:all: -r requirements.txt || goto fail
)
set NODE_USE_SYSTEM_CA=1
if not exist "node_modules\vite" (
  call npm.cmd ci || goto fail
)
if not exist "public\models\gesture_recognizer.task" (
  node scripts\fetch-assets.mjs || goto fail
)
call npm.cmd run build || goto fail
".venv\Scripts\python.exe" scripts\serve.py --open || goto fail
exit /b 0
:fail
echo Finger Motion could not start. See the error above.
pause
exit /b 1
