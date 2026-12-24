# Build AuraTune Studio standalone Windows x64 software package
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

Write-Host "[1/4] Building frontend production bundle..." -ForegroundColor Cyan
Push-Location "$Root\frontend"
pnpm build
if ($LASTEXITCODE -ne 0) { throw "Frontend build failed" }
Pop-Location

Write-Host "[2/4] Generating multi-resolution Windows icon..." -ForegroundColor Cyan
uv run python scripts/generate_icon.py
if ($LASTEXITCODE -ne 0) { throw "Icon generation failed" }

Write-Host "[3/4] Packaging AuraTuneStudio.exe via PyInstaller..." -ForegroundColor Cyan
Get-Process -Name "AuraTuneStudio" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 400
uv run pyinstaller --clean --noconfirm auratune.spec
if ($LASTEXITCODE -ne 0) { throw "PyInstaller packaging failed" }

Write-Host "[4/4] Creating portable ZIP release archive..." -ForegroundColor Cyan
$ZipPath = "$Root\dist\AuraTuneStudio-v1.1.0-Windows-x64.zip"
if (Test-Path $ZipPath) { Remove-Item $ZipPath -Force }
Compress-Archive -Path "$Root\dist\AuraTuneStudio" -DestinationPath $ZipPath -CompressionLevel Optimal

$SizeMB = [Math]::Round((Get-Item $ZipPath).Length / 1MB, 1)
Write-Host "Build complete! Portable package: $ZipPath ($SizeMB MB)" -ForegroundColor Green
