# Shared, process-scoped Windows toolchain setup. Dot-source; no installs or builds.
# Callers must save before initialization and restore in finally, including on failure.
function Save-NativeToolchainEnvironment {
    $map = @{}
    foreach ($name in @('PATH', 'LIBCLANG_PATH', 'CMAKE_GENERATOR', 'BINDGEN_EXTRA_CLANG_ARGS', 'CARGO_TARGET_DIR', 'AIR_RESOURCE_ROOT')) {
        $map[$name] = [System.Environment]::GetEnvironmentVariable($name, 'Process')
    }
    return $map
}

function Restore-NativeToolchainEnvironment($Map) {
    foreach ($name in $Map.Keys) {
        if ($null -eq $Map[$name]) {
            Remove-Item -LiteralPath "Env:$name" -ErrorAction SilentlyContinue
        } else {
            [System.Environment]::SetEnvironmentVariable($name, $Map[$name], 'Process')
        }
    }
}

function Find-VsWhere {
    foreach ($root in @(${env:ProgramFiles(x86)}, $env:ProgramFiles)) {
        if (-not $root) { continue }
        $candidate = Join-Path $root 'Microsoft Visual Studio\Installer\vswhere.exe'
        if (Test-Path -LiteralPath $candidate) { return $candidate }
    }
    return $null
}

function Find-CmakeBin {
    $vswhere = Find-VsWhere
    if ($vswhere) {
        $install = & $vswhere -latest -version '[17.0,18.0)' -products * -requires Microsoft.VisualStudio.Component.VC.CMake.Project -property installationPath 2>$null
        if ($install) {
            $cmake = Join-Path $install 'Common7\IDE\CommonExtensions\Microsoft\CMake\CMake\bin\cmake.exe'
            if (Test-Path -LiteralPath $cmake) { return (Split-Path -Parent $cmake) }
        }
    }
    $fallback = 'C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\Common7\IDE\CommonExtensions\Microsoft\CMake\CMake\bin'
    if (Test-Path -LiteralPath (Join-Path $fallback 'cmake.exe')) { return $fallback }
    $command = Get-Command cmake -ErrorAction SilentlyContinue
    if ($command) { return (Split-Path -Parent $command.Source) }
    throw 'CMake not found. Install VS2022 Build Tools CMake component or put cmake on PATH.'
}

function Find-MsvcInclude {
    $roots = @(
        'C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC',
        'C:\Program Files\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC',
        'C:\Program Files\Microsoft Visual Studio\2022\Community\VC\Tools\MSVC',
        'C:\Program Files\Microsoft Visual Studio\2022\Professional\VC\Tools\MSVC',
        'C:\Program Files\Microsoft Visual Studio\2022\Enterprise\VC\Tools\MSVC'
    )
    foreach ($root in $roots) {
        if (-not (Test-Path -LiteralPath $root)) { continue }
        $version = Get-ChildItem -LiteralPath $root -Directory | Sort-Object Name -Descending | Select-Object -First 1
        if ($version) {
            $include = Join-Path $version.FullName 'include'
            if (Test-Path -LiteralPath $include) { return $include }
        }
    }
    throw 'MSVC include directory not found under VS2022.'
}

function Find-UcrtInclude {
    $root = 'C:\Program Files (x86)\Windows Kits\10\Include'
    if (-not (Test-Path -LiteralPath $root)) { throw "Windows Kits Include not found at $root" }
    $version = Get-ChildItem -LiteralPath $root -Directory |
        Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'ucrt') } |
        Sort-Object Name -Descending | Select-Object -First 1
    if (-not $version) { throw "No ucrt include under $root" }
    return (Join-Path $version.FullName 'ucrt')
}

function Find-LibClang([string]$Explicit) {
    if ($Explicit) {
        if (-not (Test-Path -LiteralPath (Join-Path $Explicit 'libclang.dll'))) {
            throw "LIBCLANG_PATH '$Explicit' does not contain libclang.dll"
        }
        return (Resolve-Path -LiteralPath $Explicit).Path
    }
    if ($env:LIBCLANG_PATH -and (Test-Path -LiteralPath (Join-Path $env:LIBCLANG_PATH 'libclang.dll'))) {
        return (Resolve-Path -LiteralPath $env:LIBCLANG_PATH).Path
    }
    $repoRoot = Resolve-Path (Join-Path $PSScriptRoot '..\..')
    $candidates = @(
        (Join-Path $repoRoot '.air-agents\toolchains\libclang-18.1.1\libclang-18.1.1.data\platlib\clang\native'),
        (Join-Path $env:ProgramFiles 'LLVM\bin')
    )
    foreach ($candidate in $candidates) {
        if (Test-Path -LiteralPath (Join-Path $candidate 'libclang.dll')) {
            return (Resolve-Path -LiteralPath $candidate).Path
        }
    }
    throw 'libclang.dll not found. Pass -LibClangPath or set LIBCLANG_PATH to a directory containing libclang.dll (no download performed).'
}

function Initialize-NativeToolchain {
    param([string]$LibClangPath = '', [string]$CargoTargetDir = '', [switch]$NoJolt)

    if (-not $NoJolt) {
        $cmakeBin = Find-CmakeBin
        $msvcInclude = Find-MsvcInclude
        $ucrtInclude = Find-UcrtInclude
        $libclang = Find-LibClang $LibClangPath
        Write-Host "CMake bin:      $cmakeBin"
        Write-Host "MSVC include:   $msvcInclude"
        Write-Host "ucrt include:   $ucrtInclude"
        Write-Host "LIBCLANG_PATH:  $libclang"
        $env:PATH = "$cmakeBin;$env:PATH"
        $env:LIBCLANG_PATH = $libclang
        $env:CMAKE_GENERATOR = 'Visual Studio 17 2022'
        $env:BINDGEN_EXTRA_CLANG_ARGS = "-I`"$msvcInclude`" -I`"$ucrtInclude`""
    }
    if ($CargoTargetDir) {
        $env:CARGO_TARGET_DIR = $CargoTargetDir
    }
    if ($env:CARGO_TARGET_DIR) { Write-Host "CARGO_TARGET_DIR: $env:CARGO_TARGET_DIR" }
}
