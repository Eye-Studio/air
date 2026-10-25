# Reproducible Windows runner for the native Jolt physics probe.
# Discovers existing VS2022 CMake / MSVC headers / Windows SDK and libclang.
# Scoped env only; restores caller environment on exit. No downloads or installs.
#
# Usage:
#   powershell -File native/tools/run-jolt-probe.ps1
#   powershell -File native/tools/run-jolt-probe.ps1 -LibClangPath "C:\path\to\dir-with-libclang.dll"
#   powershell -File native/tools/run-jolt-probe.ps1 -SkipRun   # configure env + cargo check only
#
# Optional: set CARGO_TARGET_DIR to a prior compiled joltc-sys target to reuse the C++ build.

[CmdletBinding()]
param(
    [string]$LibClangPath = "",
    [string]$CargoTargetDir = "",
    [switch]$SkipRun,
    [switch]$AdapterTestsOnly
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

. (Join-Path $PSScriptRoot "native-toolchain.ps1")
$saved = Save-NativeToolchainEnvironment

try {
    $nativeRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
    Initialize-NativeToolchain -LibClangPath $LibClangPath -CargoTargetDir $CargoTargetDir

    Push-Location $nativeRoot
    try {
        Write-Host "`n== cargo check --bin gl-native (feature off) =="
        cargo check --offline --manifest-path .\Cargo.toml --bin gl-native
        if ($LASTEXITCODE -ne 0) { throw "gl-native cargo check failed: $LASTEXITCODE" }

        Write-Host "`n== adapter unit tests (native-jolt) =="
        cargo test --offline --manifest-path .\Cargo.toml --features native-jolt --bin jolt-physics-probe -- --nocapture
        if ($LASTEXITCODE -ne 0) { throw "adapter unit tests failed: $LASTEXITCODE" }

        if (-not $AdapterTestsOnly -and -not $SkipRun) {
            Write-Host "`n== jolt-physics-probe (real solver) =="
            cargo run --offline --manifest-path .\Cargo.toml --features native-jolt --bin jolt-physics-probe
            if ($LASTEXITCODE -ne 0) { throw "jolt-physics-probe failed: $LASTEXITCODE" }
        } elseif ($SkipRun) {
            Write-Host "SkipRun set; probe binary not executed."
        }
    } finally {
        Pop-Location
    }

    Write-Host "`nrun-jolt-probe.ps1: OK"
    exit 0
} catch {
    Write-Error $_
    exit 1
} finally {
    Restore-NativeToolchainEnvironment $saved
}
