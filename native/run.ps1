# Run from repo root so assets/ resolves correctly.
$targetDir = $env:CARGO_TARGET_DIR
if (-not $targetDir) {
    $targetDir = "$env:LOCALAPPDATA\Temp\cursor-sandbox-cache\gl-native-target"
}
$env:CARGO_TARGET_DIR = $targetDir
$exe = Join-Path $targetDir "release\gl-native.exe"

if (-not (Test-Path $exe)) {
    Write-Host "Building gl-native (release, target: $targetDir)..."
    Push-Location $PSScriptRoot
    cargo build --release
    Pop-Location
}
if (-not (Test-Path $exe)) {
    Write-Error "gl-native.exe not found at $exe"
    exit 1
}
Set-Location (Resolve-Path (Join-Path $PSScriptRoot ".."))
Write-Host "Starting $exe"
& $exe
