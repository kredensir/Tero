@echo off
setlocal
set "PATH=%USERPROFILE%\.cargo\bin;%PATH%"
set "VSWHERE=%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe"
if not exist "%VSWHERE%" set "VSWHERE=%ProgramFiles%\Microsoft Visual Studio\Installer\vswhere.exe"

set "VCVARS="
if exist "%VSWHERE%" (
  for /f "usebackq tokens=*" %%i in (`"%VSWHERE%" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do (
    if exist "%%i\VC\Auxiliary\Build\vcvars64.bat" set "VCVARS=%%i\VC\Auxiliary\Build\vcvars64.bat"
  )
)

if defined VCVARS (
  call "%VCVARS%" >nul
  if errorlevel 1 exit /b 1
) else (
  echo No se encontro Visual Studio Build Tools con el componente C++.
  echo Instala "Build Tools para Visual Studio" con la carga de trabajo C++.
  exit /b 1
)

%*
exit /b %errorlevel%
