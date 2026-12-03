[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Executable,
    [Parameter(Mandatory)][string]$Resources,
    [string]$Site = '23,179.999',
    [ValidateSet('vulkan', 'dx12')][string]$Backend = 'vulkan',
    [string]$ImageryRoot,
    [string]$FineWindow,
    [switch]$Profile
)

$ErrorActionPreference = 'Stop'
$exe = (Get-Item -LiteralPath $Executable).FullName
$resourcesPath = (Get-Item -LiteralPath $Resources).FullName
if (!(Test-Path -LiteralPath $exe -PathType Leaf) -or
    !(Test-Path -LiteralPath (Join-Path $resourcesPath 'assets') -PathType Container)) {
    throw 'Provide a native executable and an existing resource directory containing assets.'
}
$config = @{
    AIR_RESOURCE_ROOT = $resourcesPath
    AIR_QA_ETOPO_SITE = $Site
    AIR_QA_ETOPO_NO_ATMOSPHERE = $null
    AIR_QA_FINE_WINDOW = $null
    WGPU_BACKEND = $Backend
}
if ($ImageryRoot) { $config.AIR_NATIVE_BMNG_DATA_ROOT = (Get-Item -LiteralPath $ImageryRoot).FullName }
if ($FineWindow) { $config.AIR_QA_FINE_WINDOW = (Get-Item -LiteralPath $FineWindow).FullName }
if ($Profile) {
    $config.AIR_FRAME_PROFILE = '1'
    $config.AIR_FRAME_PROFILE_DIRECT = '1'
    $config.RUST_LOG = 'air_native=info'
}
$previous = @{}
try {
    foreach ($name in $config.Keys) {
        $previous[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
        [Environment]::SetEnvironmentVariable($name, $config[$name], 'Process')
    }
    & $exe --scene earth
    if ($LASTEXITCODE -ne 0) { throw "Native ETOPO QA exited with code $LASTEXITCODE." }
} finally {
    foreach ($name in $previous.Keys) {
        [Environment]::SetEnvironmentVariable($name, $previous[$name], 'Process')
    }
}
