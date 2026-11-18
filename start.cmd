@echo off
setlocal
REM ============================================================
REM  GeoMatch - start everything in this one terminal
REM    1. database (Docker: PostGIS)
REM    2. install packages if missing
REM    3. database migrations (+ sample data on first run)
REM    4. backend  (http://localhost:3000)
REM    5. frontend (http://localhost:5173)
REM  Press Ctrl+C to stop both servers (then Y if asked "Terminate batch job?").
REM ============================================================

cd /d "%~dp0"

echo.
echo [1/5] Starting the database (Docker)...
docker info >nul 2>&1
if errorlevel 1 (
  echo   Docker is not running. Start Docker Desktop, wait until it says "running", then run start.cmd again.
  goto :fail
)
docker compose up -d postgres
if errorlevel 1 goto :fail

echo   Waiting for the database to be ready...
set /a tries=0
:waitdb
for /f %%s in ('docker inspect -f "{{.State.Health.Status}}" geomatch-postgres 2^>nul') do set dbstatus=%%s
if "%dbstatus%"=="healthy" goto :dbready
set /a tries+=1
if %tries% geq 60 (
  echo   Database did not become ready in 2 minutes. Check: docker logs geomatch-postgres
  goto :fail
)
timeout /t 2 /nobreak >nul
goto :waitdb
:dbready
echo   Database is ready.

echo.
echo [2/5] Checking packages...
if not exist "backend\node_modules" (
  echo   Installing backend packages...
  call npm --prefix backend install
  if errorlevel 1 goto :fail
)
if not exist "frontend\node_modules" (
  echo   Installing frontend packages...
  call npm --prefix frontend install
  if errorlevel 1 goto :fail
)
if not exist "backend\.env" (
  echo   backend\.env is missing: copying backend\.env.example. Add your GROQ_API_KEY to backend\.env for AI.
  copy "backend\.env.example" "backend\.env" >nul
)

echo.
echo [3/5] Database migrations...
call npm --prefix backend run -s db:migrate
if errorlevel 1 goto :fail

REM Load sample data only on the first run (when there are no Chennai areas yet),
REM so restarting never wipes requests you have added. Use "Reset demo" in the app to reset.
set areas=0
for /f %%n in ('docker exec geomatch-postgres psql -U postgres -d geomatch -tAc "SELECT COUNT(*) FROM chennai_areas" 2^>nul') do set areas=%%n
if "%areas%"=="0" (
  echo   First run: loading sample data...
  call npm --prefix backend run -s db:seed
  if errorlevel 1 goto :fail
) else (
  echo   Sample data already loaded.
)

echo.
echo [4/5] Starting backend  on http://localhost:3000
echo [5/5] Starting frontend on http://localhost:5173
echo.
echo   Customer: http://localhost:5173/user    Admin: http://localhost:5173/admin
echo   Press Ctrl+C to stop both.
echo   (If Windows then asks "Terminate batch job (Y/N)?", press Y.)
echo.

REM Both servers run under one Node helper: output is labelled, keyboard input is not
REM connected to them, and Ctrl+C stops both (and everything they started) cleanly.
node "%~dp0scripts\dev.js"
exit /b %errorlevel%

:fail
echo.
echo   GeoMatch did not start. See the message above.
pause
exit /b 1
