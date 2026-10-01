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

function Save-Env([string[]]$Names) {
    $map = @{}
    foreach ($n in $Names) {
        $map[$n] = [System.Environment]::GetEnvironmentVariable($n, "Process")
    }
    return $map
}

function Restore-Env($Map) {
    foreach ($k in $Map.Keys) {
        $val = $Map[$k]
        if ($null -eq $val -or $val -eq "") {
            Remove-Item -Path "Env:$k" -ErrorAction SilentlyContinue
        } else {
            Set-Item -Path "Env:$k" -Value $val
        }
    }
}

function Find-VsWhere {
    $candidates = @(
        "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe",
        "${env:ProgramFiles}\Microsoft Visual Studio\Installer\vswhere.exe"
    )
    foreach ($c in $candidates) {
        if (Test-Path -LiteralPath $c) { return $c }
    }
    return $null
}

function Find-CmakeBin {
    $vswhere = Find-VsWhere
    if ($vswhere) {
        $install = & $vswhere -latest -version '[17.0,18.0)' -products * -requires Microsoft.VisualStudio.Component.VC.CMake.Project -property installationPath 2>$null
        if ($install) {
            $cmake = Join-Path $install "Common7\IDE\CommonExtensions\Microsoft\CMake\CMake\bin\cmake.exe"
            if (Test-Path -LiteralPath $cmake) {
                return (Split-Path -Parent $cmake)
            }
        }
    }
    # Build Tools fallback used on this host.
    $fallback = "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\Common7\IDE\CommonExtensions\Microsoft\CMake\CMake\bin"
    if (Test-Path -LiteralPath (Join-Path $fallback "cmake.exe")) {
        return $fallback
    }
    $cmd = Get-Command cmake -ErrorAction SilentlyContinue
    if ($cmd) { return (Split-Path -Parent $cmd.Source) }
    throw "CMake not found. Install VS2022 Build Tools CMake component or put cmake on PATH."
}

function Find-MsvcInclude {
    $roots = @(
        "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC",
        "C:\Program Files\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC",
        "C:\Program Files\Microsoft Visual Studio\2022\Community\VC\Tools\MSVC",
        "C:\Program Files\Microsoft Visual Studio\2022\Professional\VC\Tools\MSVC",
        "C:\Program Files\Microsoft Visual Studio\2022\Enterprise\VC\Tools\MSVC"
    )
    foreach ($root in $roots) {
        if (-not (Test-Path -LiteralPath $root)) { continue }
        $ver = Get-ChildItem -LiteralPath $root -Directory | Sort-Object Name -Descending | Select-Object -First 1
        if ($ver) {
            $inc = Join-Path $ver.FullName "include"
            if (Test-Path -LiteralPath $inc) { return $inc }
        }
    }
    throw "MSVC include directory not found under VS2022."
}

function Find-UcrtInclude {
    $kitRoot = "C:\Program Files (x86)\Windows Kits\10\Include"
    if (-not (Test-Path -LiteralPath $kitRoot)) {
        throw "Windows Kits Include not found at $kitRoot"
    }
    $ver = Get-ChildItem -LiteralPath $kitRoot -Directory |
        Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName "ucrt") } |
        Sort-Object Name -Descending |
        Select-Object -First 1
    if (-not $ver) { throw "No ucrt include under $kitRoot" }
    return (Join-Path $ver.FullName "ucrt")
}

function Find-LibClang([string]$Explicit) {
    if ($Explicit) {
        $dll = Join-Path $Explicit "libclang.dll"
        if (-not (Test-Path -LiteralPath $dll)) {
            throw "LIBCLANG_PATH '$Explicit' does not contain libclang.dll"
        }
        return $Explicit
    }
    if ($env:LIBCLANG_PATH -and (Test-Path -LiteralPath (Join-Path $env:LIBCLANG_PATH "libclang.dll"))) {
        return $env:LIBCLANG_PATH
    }
    $repoRoot = Resolve-Path (Join-Path $PSScriptRoot "..\..")
    $candidates = @(
        (Join-Path $repoRoot ".air-agents\toolchains\libclang-18.1.1\libclang-18.1.1.data\platlib\clang\native"),
        (Join-Path $env:ProgramFiles "LLVM\bin")
    )
    foreach ($c in $candidates) {
        try {
            $full = [System.IO.Path]::GetFullPath($c)
        } catch {
            continue
        }
        if (Test-Path -LiteralPath (Join-Path $full "libclang.dll")) {
            return $full
        }
    }
    throw "libclang.dll not found. Pass -LibClangPath or set LIBCLANG_PATH to a directory containing libclang.dll (no download performed)."
}

$saved = Save-Env @(
    "PATH", "LIBCLANG_PATH", "CMAKE_GENERATOR", "BINDGEN_EXTRA_CLANG_ARGS", "CARGO_TARGET_DIR"
)

try {
    $nativeRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
    $cmakeBin = Find-CmakeBin
    $msvcInc = Find-MsvcInclude
    $ucrtInc = Find-UcrtInclude
    $libclang = Find-LibClang $LibClangPath

    Write-Host "CMake bin:      $cmakeBin"
    Write-Host "MSVC include:   $msvcInc"
    Write-Host "ucrt include:   $ucrtInc"
    Write-Host "LIBCLANG_PATH:  $libclang"

    $env:PATH = "$cmakeBin;$($saved['PATH'])"
    $env:LIBCLANG_PATH = $libclang
    $env:CMAKE_GENERATOR = "Visual Studio 17 2022"
    # Quoted -I paths for bindgen/clang on Windows.
    $env:BINDGEN_EXTRA_CLANG_ARGS = "-I`"$msvcInc`" -I`"$ucrtInc`""

    if ($CargoTargetDir) {
        $env:CARGO_TARGET_DIR = $CargoTargetDir
    }
    if ($env:CARGO_TARGET_DIR) {
        Write-Host "CARGO_TARGET_DIR: $($env:CARGO_TARGET_DIR)"
    }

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
    Restore-Env $saved
}
