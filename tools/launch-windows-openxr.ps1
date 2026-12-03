#Requires -Version 5.1
<#
.SYNOPSIS
  Foreground Windows launcher for packaged GROUND --vr with process-scoped OpenXR runtime override.

.DESCRIPTION
  Sets Khronos process-only XR_RUNTIME_JSON to a trusted drive-absolute runtime manifest path.
  Optionally sets AIR_NATIVE_OPENXR_LOADER_PATH (same contract as gl-native / openxr_gameplay_host).
  Does not edit registry, Steam, PATH, or download/copy DLLs. Child is started with UseShellExecute=$false.
  Inherited AIR_NATIVE_OPENXR_LOADER_PATH is cleared unless -OpenXrLoader or -UseCallerOpenXrLoader validates one.

.PARAMETER GroundExe
  Drive-absolute path to trusted GROUND.exe (openxr-vulkan build).

.PARAMETER RuntimeManifest
  Drive-absolute path to trusted vendor OpenXR active_runtime.json (or equivalent manifest).

.PARAMETER OpenXrLoader
  Optional drive-absolute path to trusted openxr_loader.dll for Entry::load_from.

.PARAMETER UseCallerOpenXrLoader
  When set, forwards the caller process AIR_NATIVE_OPENXR_LOADER_PATH after the same validation.
  Mutually exclusive with -OpenXrLoader.

.PARAMETER Scene
  Optional stable scene id (default lab-room). Only native CLI stable ids are accepted.

.LINK
  https://registry.khronos.org/OpenXR/specs/1.1/loader.html#runtime-override
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string] $GroundExe,

    [Parameter(Mandatory = $true)]
    [string] $RuntimeManifest,

    [Parameter(Mandatory = $false)]
    [string] $OpenXrLoader,

    [switch] $UseCallerOpenXrLoader,

    [Parameter(Mandatory = $false)]
    [string] $Scene = 'lab-room'
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$Script:StableSceneIds = @(
    'earth', 'lab-room', 'orbit', 'lake', 'rocket', 'forest'
)

function Format-SingleProcessArgument {
    param([string] $Value)
    if ($null -eq $Value) { return '""' }
    if ($Value -notmatch '[\s"]') { return $Value }
    return '"' + ($Value -replace '"', '\"') + '"'
}

function Test-AirDriveAbsoluteLocalFile {
    param(
        [string] $Path,
        [string] $Label,
        [string] $RequiredExtension
    )
    if ([string]::IsNullOrWhiteSpace($Path)) {
        throw "${Label}: path must be non-empty."
    }
    $trimmed = $Path.Trim()
    if ($trimmed -notmatch '^[A-Za-z]:[\\/]') {
        throw "${Label}: must be a drive-absolute local path (got '$Path')."
    }
    $full = [System.IO.Path]::GetFullPath($trimmed)
    if ($full -notmatch '^[A-Za-z]:[\\/]') {
        throw "${Label}: resolved path must stay drive-absolute local (got '$full')."
    }
    if (-not (Test-Path -LiteralPath $full -PathType Leaf)) {
        throw "${Label}: not an existing file: '$full'."
    }
    if (-not [string]::IsNullOrEmpty($RequiredExtension)) {
        $ext = [System.IO.Path]::GetExtension($full)
        if ($ext -ne $RequiredExtension) {
            throw "${Label}: expected a *${RequiredExtension} file (got '$full')."
        }
    }
    return $full
}

function Resolve-AirStableSceneId {
    param([string] $Scene)
    if ([string]::IsNullOrWhiteSpace($Scene)) {
        return $null
    }
    $id = $Scene.Trim()
    if ($Script:StableSceneIds -notcontains $id) {
        throw "Scene: must be one of: $($Script:StableSceneIds -join ', ') (got '$id')."
    }
    return $id
}

$groundPath = Test-AirDriveAbsoluteLocalFile -Path $GroundExe -Label 'GroundExe' -RequiredExtension '.exe'
$runtimeJsonPath = Test-AirDriveAbsoluteLocalFile -Path $RuntimeManifest -Label 'RuntimeManifest' -RequiredExtension '.json'
$stableScene = Resolve-AirStableSceneId -Scene $Scene

$loaderPath = $null
if ($UseCallerOpenXrLoader -and -not [string]::IsNullOrWhiteSpace($OpenXrLoader)) {
    throw 'Use -OpenXrLoader or -UseCallerOpenXrLoader, not both.'
}
if (-not [string]::IsNullOrWhiteSpace($OpenXrLoader)) {
    $loaderPath = Test-AirDriveAbsoluteLocalFile -Path $OpenXrLoader -Label 'OpenXrLoader' -RequiredExtension '.dll'
}
elseif ($UseCallerOpenXrLoader) {
    $callerLoader = [System.Environment]::GetEnvironmentVariable('AIR_NATIVE_OPENXR_LOADER_PATH', 'Process')
    if ([string]::IsNullOrWhiteSpace($callerLoader)) {
        throw 'UseCallerOpenXrLoader: AIR_NATIVE_OPENXR_LOADER_PATH is unset in the caller process.'
    }
    $loaderPath = Test-AirDriveAbsoluteLocalFile -Path $callerLoader.Trim() -Label 'AIR_NATIVE_OPENXR_LOADER_PATH' -RequiredExtension '.dll'
}

$argumentList = New-Object System.Collections.Generic.List[string]
[void] $argumentList.Add('--vr')
if ($null -ne $stableScene) {
    [void] $argumentList.Add('--scene')
    [void] $argumentList.Add($stableScene)
}

$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = $groundPath
$argArray = $argumentList.ToArray()
if ($psi.PSObject.Properties.Name -contains 'ArgumentList') {
    foreach ($token in $argArray) {
        $null = $psi.ArgumentList.Add($token)
    }
}
else {
    $psi.Arguments = ($argArray | ForEach-Object { Format-SingleProcessArgument $_ }) -join ' '
}
$psi.UseShellExecute = $false
$psi.WorkingDirectory = [System.IO.Path]::GetDirectoryName($groundPath)

foreach ($entry in [System.Environment]::GetEnvironmentVariables('Process').GetEnumerator()) {
    $name = [string] $entry.Key
    $psi.EnvironmentVariables[$name] = [string] $entry.Value
}
if ($psi.EnvironmentVariables.ContainsKey('AIR_NATIVE_OPENXR_LOADER_PATH')) {
    $null = $psi.EnvironmentVariables.Remove('AIR_NATIVE_OPENXR_LOADER_PATH')
}

$psi.EnvironmentVariables['XR_RUNTIME_JSON'] = $runtimeJsonPath
if ($null -ne $loaderPath) {
    $psi.EnvironmentVariables['AIR_NATIVE_OPENXR_LOADER_PATH'] = $loaderPath
}

$process = [System.Diagnostics.Process]::Start($psi)
if ($null -eq $process) {
    throw 'Failed to start child process.'
}
$process.WaitForExit()
exit $process.ExitCode