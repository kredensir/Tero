param(
  [switch]$NoBundle
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

Write-Host "Copiando dependencias del frontend..." -ForegroundColor Cyan
npm run vendor
if ($LASTEXITCODE -ne 0) {
  throw "No se pudieron copiar las dependencias del frontend."
}

$buildArgs = "npx tauri build"
if ($NoBundle) {
  $buildArgs += " --no-bundle"
}

Write-Host "Compilando Tero (release)..." -ForegroundColor Cyan
& cmd /c "scripts\msvc.cmd $buildArgs"
if ($LASTEXITCODE -ne 0) {
  throw "La compilacion fallo con codigo $LASTEXITCODE."
}

if (-not $NoBundle) {
  Write-Host ""
  Write-Host "Listo. Instalador en: src-tauri\target\release\bundle\nsis" -ForegroundColor Green
}
