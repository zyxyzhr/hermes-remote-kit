@echo off
rem Windows native build (no bash required). Same steps as build.sh.
rem Usage: build.bat         build signed release (needs keystore\release.keystore)
rem        build.bat debug   build unsigned debug package
setlocal enabledelayedexpansion
cd /d "%~dp0"

if "%JAVA_HOME%"=="" (
  for /f "delims=" %%j in ('where javac 2^>nul') do (
    set "JC=%%~dpj"
    set "JAVA_HOME=!JC:~0,-1!\.."
    goto :jdk_ok
  )
)
:jdk_ok
if not exist "%JAVA_HOME%\bin\javac.exe" (
  echo [error] JDK 17+ not found. Set JAVA_HOME first.
  exit /b 1
)

if "%ANDROID_HOME%"=="" (
  echo [error] Android SDK not found. Set ANDROID_HOME first.
  exit /b 1
)
set "SDK=%ANDROID_HOME%"

rem Prefer standard layout build-tools\*, fall back to flat android-* layout
set "TOOLSDIR="
for /d %%d in ("%SDK%\build-tools\*") do set "TOOLSDIR=%%d"
if "%TOOLSDIR%"=="" for /d %%d in ("%SDK%\android-*") do if exist "%%d\aapt2.exe" set "TOOLSDIR=%%d"
if "%TOOLSDIR%"=="" (
  echo [error] aapt2 not found under SDK.
  exit /b 1
)

set "AJAR="
for /d %%d in ("%SDK%\platforms\android-*") do if exist "%%d\android.jar" set "AJAR=%%d\android.jar"
if "%AJAR%"=="" for /d %%d in ("%SDK%\*ext*") do if exist "%%d\android.jar" set "AJAR=%%d\android.jar"
if "%AJAR%"=="" (
  echo [error] android.jar not found under SDK.
  exit /b 1
)

echo ==^> JDK         %JAVA_HOME%
echo ==^> SDK         %SDK%
echo ==^> tools       %TOOLSDIR%
echo ==^> android.jar %AJAR%

if exist classes rmdir /s /q classes
if exist dex rmdir /s /q dex
if exist build rmdir /s /q build
mkdir classes
mkdir dex
mkdir build

echo ==^> [1/6] javac --release 8
"%JAVA_HOME%\bin\javac" -encoding UTF-8 --release 8 -nowarn -classpath "%AJAR%" -d classes src\dev\hermes\remote\*.java
if errorlevel 1 goto err

echo ==^> [2/6] jar
"%JAVA_HOME%\bin\jar" cf classes.jar -C classes .
if errorlevel 1 goto err

echo ==^> [3/6] d8
call "%TOOLSDIR%\d8.bat" --release --min-api 28 --lib "%AJAR%" --output dex classes.jar
if errorlevel 1 goto err
if not exist dex\classes.dex goto err

echo ==^> [4/6] aapt2 compile + link + dex
"%TOOLSDIR%\aapt2.exe" compile --dir res -o build\res.zip
if errorlevel 1 goto err
"%TOOLSDIR%\aapt2.exe" link --manifest AndroidManifest.xml -I "%AJAR%" -A assets -R build\res.zip --auto-add-overlay -o build\app-unsigned.apk
if errorlevel 1 goto err
python tools\add_dex.py build\app-unsigned.apk dex\classes.dex
if errorlevel 1 goto err

echo ==^> [5/6] zipalign
"%TOOLSDIR%\zipalign.exe" -f -p 4 build\app-unsigned.apk build\app-aligned.apk
if errorlevel 1 goto err

if /i "%~1"=="debug" (
  for /f "delims=" %%v in ('python tools\get_version.py') do set "VER=%%v"
  if "!VER!"=="" set "VER=0.0.0"
  copy /y build\app-aligned.apk "build\hermes-remote-!VER!-unsigned.apk" >nul
  echo.
  echo OK %cd%\build\hermes-remote-!VER!-unsigned.apk
  exit /b 0
)

if not exist keystore\release.keystore goto noks
if not exist keystore\keystore.properties goto noks

echo ==^> [6/6] apksigner
for /f "usebackq tokens=1,2 delims==" %%a in ("keystore\keystore.properties") do set "%%a=%%b"
if "%storePassword%"=="" goto noks
if "%keyPassword%"=="" set "keyPassword=%storePassword%"
call "%TOOLSDIR%\apksigner.bat" sign --ks "keystore\%storeFile%" --ks-pass "pass:%storePassword%" --key-pass "pass:%keyPassword%" --ks-key-alias "%keyAlias%" --out "build\hermes-remote.apk" "build\app-aligned.apk"
if errorlevel 1 goto err
echo.
echo OK %cd%\build\hermes-remote.apk
exit /b 0

:noks
echo.
echo [error] Missing keystore\release.keystore or keystore\keystore.properties
echo         See README "Signing" section, or run: build.bat debug
exit /b 1

:err
echo.
echo BUILD FAILED
exit /b 1
