# Build and launch the existing windowed native app with Jolt explicitly enabled.
# -BuildOnly, -CheckOnly and -TestOnly are mutually exclusive and never launch it.
# -CheckOnly covers every native binary and test target, not just the game.
# -BuildProfile Release is explicit; Dev remains the default for every mode.
[CmdletBinding()]
param(
    [switch]$NoJolt,
    [switch]$BuildOnly,
    [switch]$CheckOnly,
    [switch]$TestOnly,
    [string]$LibClangPath = '',
    [string]$CargoTargetDir = '',
    [ValidateSet('Dev', 'Release')]
    [string]$BuildProfile = 'Dev'
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'native-toolchain.ps1')
$saved = Save-NativeToolchainEnvironment
$exitCode = 1

try {
    if (([int]$BuildOnly.IsPresent + [int]$CheckOnly.IsPresent + [int]$TestOnly.IsPresent) -gt 1) {
        throw 'Choose only one of -BuildOnly, -CheckOnly or -TestOnly.'
    }
    if ($CargoTargetDir) { $CargoTargetDir = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($CargoTargetDir) }
    Initialize-NativeToolchain -LibClangPath $LibClangPath -CargoTargetDir $CargoTargetDir -NoJolt:$NoJolt
    $nativeRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
    # Release asset discovery stays fail-closed. This repository launcher names
    # its resource root explicitly; never replace a caller's nonempty choice.
    if ([string]::IsNullOrEmpty($env:AIR_RESOURCE_ROOT)) {
        $env:AIR_RESOURCE_ROOT = Split-Path -Parent $nativeRoot
    }
    Push-Location $nativeRoot
    try {
        $cargoArgs = @('--offline', '--manifest-path', '.\Cargo.toml')
        if ($BuildProfile -eq 'Release') { $cargoArgs += '--release' }
        if ($CheckOnly) { $cargoArgs += '--all-targets' }
        elseif ($TestOnly) { $cargoArgs += '--lib' }
        else { $cargoArgs += @('--bin', 'gl-native') }
        if ($NoJolt) { $cargoArgs += '--no-default-features' }
        else { $cargoArgs += @('--features', 'native-jolt') }

        if ($CheckOnly) {
            & cargo check @cargoArgs
            $exitCode = $LASTEXITCODE
        } elseif ($TestOnly) {
            & cargo test @cargoArgs
            $exitCode = $LASTEXITCODE
        } else {
            # Cargo reports the exact artifact even with target-dir/config overrides.
            $executable = $null
            & cargo build @cargoArgs --message-format=json-render-diagnostics | ForEach-Object {
                $message = $_ | ConvertFrom-Json
                if ($message.reason -eq 'compiler-artifact' -and $message.target.name -eq 'gl-native' -and $message.executable) {
                    $executable = $message.executable
                } elseif ($message.reason -eq 'compiler-message' -and $message.message.rendered) {
                    Write-Host $message.message.rendered
                }
            }
            $exitCode = $LASTEXITCODE
            if ($exitCode -eq 0 -and -not $BuildOnly) {
                if (-not $executable -or -not (Test-Path -LiteralPath $executable -PathType Leaf)) {
                    $exitCode = 1
                    throw 'Cargo succeeded but did not report a gl-native executable.'
                }
                & $executable
                $exitCode = $LASTEXITCODE
            }
        }
    } finally {
        Pop-Location
    }
} catch {
    if ($exitCode -eq 0) { $exitCode = 1 }
    Write-Error $_ -ErrorAction Continue
} finally {
    Restore-NativeToolchainEnvironment $saved
    $global:LASTEXITCODE = $exitCode
}
exit $exitCode
