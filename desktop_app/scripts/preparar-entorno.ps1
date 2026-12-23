# Prepara la PC para usar y modificar STRUCTURAL DESIGN desde su código (lo llama Preparar-entorno.bat).
#
# Revisa lo que ya hay y solo instala lo que falta:
#   1. Python 3.12: usa el que ya esté instalado; si no hay, instala Python 3.12 solo para este usuario (winget).
#      No cambia ni desinstala otros Python de la PC.
#   2. Entorno del proyecto (.venv): las librerías del motor van en la carpeta del proyecto, con las versiones de
#      requirements.txt; así no chocan con las de otros programas. Si ya está bien, no se reinstala.
#   3. Node.js 18 o más nuevo: si falta o es muy antiguo, instala la versión LTS (winget).
#   4. Librerías de la interfaz (npm ci), solo si faltan o cambió package-lock.json.
#   5. Compila la interfaz y prueba que el programa calcule (autoprueba sin ventana).
# Todo queda anotado en preparar-entorno.log, en la carpeta del proyecto.
# Los errores se revisan con el código de salida de cada programa: en PowerShell 5.1, «Stop» convierte en error
# cualquier aviso que un programa escriba en stderr (pip, npm)
$ErrorActionPreference = "Continue"
$Raiz = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$App = Join-Path $Raiz "desktop_app"
$Venv = Join-Path $Raiz ".venv"
$PyVenv = Join-Path $Venv "Scripts\python.exe"
$VersionPython = "3.12"
$NodeMinimo = 18
Start-Transcript -Path (Join-Path $Raiz "preparar-entorno.log") -Force | Out-Null

function Titulo($n, $texto) { Write-Host ""; Write-Host "[$n/5] $texto" -ForegroundColor Cyan }
function Ok($texto) { Write-Host "      OK  $texto" -ForegroundColor Green }
function Info($texto) { Write-Host "      $texto" }
function Falla($texto) {
  Write-Host ""; Write-Host "  No se pudo terminar: $texto" -ForegroundColor Red
  Write-Host "  El detalle quedó en preparar-entorno.log. Puedes volver a ejecutar Preparar-entorno.bat cuando lo resuelvas."
  Stop-Transcript | Out-Null; exit 1
}
# Tras instalar con winget, esta ventana aún no ve el PATH nuevo: se vuelve a leer del registro
function Refrescar-Path {
  $env:Path = [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [Environment]::GetEnvironmentVariable("Path", "User")
}
function Hay-Winget { return [bool](Get-Command winget -ErrorAction SilentlyContinue) }
function Instalar-Winget($id, $extra) {
  if (-not (Hay-Winget)) { return $false }
  $argumentos = @("install", "--id", $id, "-e", "--silent", "--accept-package-agreements", "--accept-source-agreements") + $extra
  & winget @argumentos | Out-Host
  Refrescar-Path
  return $true
}

# Devuelve "3.12" (mayor.menor) de un python.exe, o $null si no responde. Se saltan los accesos de la Microsoft Store
# (WindowsApps), que no son Python sino un enlace a la tienda.
function Version-De($exe) {
  if (-not $exe -or -not (Test-Path $exe) -or $exe -like "*\WindowsApps\*") { return $null }
  try { $v = & $exe -c "import sys; print('%d.%d' % sys.version_info[:2])" 2>$null; if ($LASTEXITCODE -eq 0) { return "$v".Trim() } } catch { }
  return $null
}
function Buscar-Python {
  $candidatos = @()
  if (Get-Command py -ErrorAction SilentlyContinue) {
    try { $r = & py "-$VersionPython" -c "import sys; print(sys.executable)" 2>$null; if ($LASTEXITCODE -eq 0) { $candidatos += "$r".Trim() } } catch { }
  }
  $candidatos += @(
    (Join-Path $env:LOCALAPPDATA "Programs\Python\Python312\python.exe"),
    (Join-Path $env:ProgramFiles "Python312\python.exe")
  )
  $candidatos += @(Get-Command python -All -ErrorAction SilentlyContinue | ForEach-Object { $_.Source })
  foreach ($c in $candidatos) { if ((Version-De $c) -eq $VersionPython) { return $c } }
  return $null
}

Write-Host "STRUCTURAL DESIGN - preparar el entorno para modificar el código" -ForegroundColor White
Write-Host "Carpeta: $Raiz"

# 1. Python
Titulo 1 "Python $VersionPython"
$Python = Buscar-Python
if ($Python) { Ok "ya instalado: $Python" }
else {
  Info "No hay Python $VersionPython en esta PC. Se instala solo para tu usuario (los otros Python no se tocan)..."
  if (-not (Instalar-Winget "Python.Python.$VersionPython" @("--scope", "user"))) {
    Falla "falta winget. Instala Python $VersionPython desde https://www.python.org/downloads/ y vuelve a ejecutar este archivo."
  }
  $Python = Buscar-Python
  if (-not $Python) { Falla "Python $VersionPython no quedó instalado. Instálalo desde https://www.python.org/downloads/ y vuelve a ejecutar este archivo." }
  Ok "instalado: $Python"
}

# 2. Entorno del proyecto
Titulo 2 "Entorno del proyecto (.venv) y librerías del motor"
if ((Test-Path $PyVenv) -and ((Version-De $PyVenv) -ne $VersionPython)) {
  Info "El entorno existente no es de Python $VersionPython (o está dañado): se vuelve a crear."
  Remove-Item -Recurse -Force $Venv
}
if (-not (Test-Path $PyVenv)) {
  Info "Creando el entorno..."
  & $Python -m venv $Venv
  if ($LASTEXITCODE -ne 0) { Falla "no se pudo crear el entorno .venv." }
}
$Requisitos = Join-Path $Raiz "requirements.txt"
& $PyVenv -m pip install --disable-pip-version-check -q -r $Requisitos
if ($LASTEXITCODE -ne 0) { Falla "no se pudieron instalar las librerías de Python (revisa tu conexión a internet)." }
& $PyVenv -c "import numpy, scipy, shapely, ezdxf, comtypes, win32com.client"
if ($LASTEXITCODE -ne 0) { Falla "las librerías de Python no cargan." }
Ok "librerías al día (requirements.txt)"

# 3. Node.js
Titulo 3 "Node.js $NodeMinimo o más nuevo"
Refrescar-Path
function Version-Node {
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) { return 0 }
  try { $v = (& node -v) -replace "^v", ""; return [int]($v.Split(".")[0]) } catch { return 0 }
}
$Node = Version-Node
if ($Node -ge $NodeMinimo) { Ok "ya instalado: v$((& node -v) -replace '^v', '')" }
else {
  if ($Node -gt 0) { Info "Tienes Node $Node, muy antiguo para la interfaz. Se instala la versión LTS..." }
  else { Info "No hay Node.js en esta PC. Se instala la versión LTS (Windows puede pedir permiso)..." }
  if (-not (Instalar-Winget "OpenJS.NodeJS.LTS" @())) {
    Falla "falta winget. Instala Node.js LTS desde https://nodejs.org/ y vuelve a ejecutar este archivo."
  }
  $Node = Version-Node
  if ($Node -lt $NodeMinimo) { Falla "Node.js no quedó instalado. Instálalo desde https://nodejs.org/ (LTS), cierra esta ventana y vuelve a ejecutar este archivo." }
  Ok "instalado: v$((& node -v) -replace '^v', '')"
}

# 4. Librerías de la interfaz
Titulo 4 "Librerías de la interfaz (npm)"
Set-Location $App
$Lock = Join-Path $App "package-lock.json"
$Marca = Join-Path $App "node_modules\.lock-preparado"
$Huella = (Get-FileHash $Lock -Algorithm SHA256).Hash
$Electron = Join-Path $App "node_modules\electron\dist\electron.exe"
if ((Test-Path $Electron) -and (Test-Path $Marca) -and ((Get-Content $Marca -Raw).Trim() -eq $Huella)) { Ok "ya instaladas" }
else {
  Info "Instalando (la primera vez tarda unos minutos)..."
  & npm ci --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { Falla "npm ci falló (revisa tu conexión a internet)." }
  Set-Content -Path $Marca -Value $Huella -Encoding ascii
  Ok "instaladas"
}

# 5. Compilar y probar
Titulo 5 "Compilar la interfaz y probar el programa"
& npm run build
if ($LASTEXITCODE -ne 0) { Falla "la interfaz no compiló (npm run build)." }
$env:STRUCTURAL_BEAM_SELFTEST = "1"
$Prueba = & $Electron . 2>$null | Select-String '^\{"ok"' | Select-Object -Last 1
Remove-Item Env:STRUCTURAL_BEAM_SELFTEST
if (-not $Prueba -or "$Prueba" -notmatch '"ok":true') { Falla "la autoprueba no pasó: $Prueba" }
Ok "el motor diseña las vigas del modelo de ejemplo"

Write-Host ""
Write-Host "Listo. Abre el programa con doble clic en «Abrir-STRUCTURAL-DESIGN.vbs»." -ForegroundColor Green
Write-Host "Después de cambiar el código de la interfaz, vuelve a ejecutar este archivo (o «npm run build» en desktop_app)."
Stop-Transcript | Out-Null
