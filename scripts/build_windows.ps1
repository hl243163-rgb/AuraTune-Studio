# Build CrestEQ standalone Windows x64 software package
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

Write-Host "[1/5] Staging verified Equalizer APO v1.4.2 offline installer..." -ForegroundColor Cyan
uv run python scripts/fetch_eq_apo_installer.py
if ($LASTEXITCODE -ne 0) { throw "Failed to stage Equalizer APO installer" }

Write-Host "[2/5] Building frontend production bundle..." -ForegroundColor Cyan
Push-Location "$Root\frontend"
pnpm build
if ($LASTEXITCODE -ne 0) { throw "Frontend build failed" }
Pop-Location

Write-Host "[3/5] Generating multi-resolution CrestEQ Windows icon..." -ForegroundColor Cyan
uv run python scripts/generate_icon.py
if ($LASTEXITCODE -ne 0) { throw "Icon generation failed" }

Write-Host "[4/5] Packaging CrestEQ.exe via PyInstaller..." -ForegroundColor Cyan
Get-Process -Name "CrestEQ","AuraTuneStudio" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 400
uv run pyinstaller --clean --noconfirm cresteq.spec
if ($LASTEXITCODE -ne 0) { throw "PyInstaller packaging failed" }

Write-Host "[5/5] Creating portable ZIP release archive..." -ForegroundColor Cyan
$ZipPath = "$Root\dist\CrestEQ-v2.0.0-Windows-x64.zip"
if (Test-Path $ZipPath) { Remove-Item $ZipPath -Force }
Compress-Archive -Path "$Root\dist\CrestEQ" -DestinationPath $ZipPath -CompressionLevel Optimal

$SizeMB = [Math]::Round((Get-Item $ZipPath).Length / 1MB, 1)
Write-Host "Build complete! Portable package: $ZipPath ($SizeMB MB)" -ForegroundColor Green
