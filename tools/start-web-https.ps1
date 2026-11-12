[CmdletBinding()]
param(
    [string]$Address = '192.168.2.80',
    [int]$Port = 4173,
    [string]$TlsDirectory = "$env:LOCALAPPDATA\Air\tls",
    [switch]$DisableWorldDetail,
    [switch]$DisablePointRelief
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$pfx = Join-Path $TlsDirectory 'air-lan.pfx'
$public = Join-Path $TlsDirectory 'air-lan.cer'
if (!(Test-Path -LiteralPath $pfx) -or !(Test-Path -LiteralPath $public)) {
    throw 'Missing LAN certificate. Run tools/create-lan-certificate.ps1 with PowerShell 7 first.'
}
$cert = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new($public)
try {
    if ($cert.NotAfter -le [DateTime]::Now -or $cert.NotBefore -gt [DateTime]::Now) {
        throw 'LAN certificate is expired or not yet valid. Renew it before starting HTTPS.'
    }
} finally { $cert.Dispose() }
$dist = Join-Path $root 'dist'
if (!(Test-Path -LiteralPath (Join-Path $dist 'index.html'))) { throw 'Run npm run build before starting HTTPS.' }
Copy-Item -LiteralPath $public -Destination (Join-Path $dist 'air-lan.cer') -Force
$previousPfx = $env:AIR_TLS_PFX
$previousDetailRoot = $env:AIR_WORLD_DETAIL_ROOT
$previousPointRoot = $env:AIR_WORLD_POINT_ROOT
$previousLocalhostAlias = $env:AIR_LOCALHOST_ALIAS
$env:AIR_TLS_PFX = $pfx
$env:AIR_LOCALHOST_ALIAS = '1'
if (!$DisableWorldDetail) {
    $env:AIR_WORLD_DETAIL_ROOT = Join-Path $root 'assets/world/imagery/esa-worldcover-2021/on-demand-v2'
} else { $env:AIR_WORLD_DETAIL_ROOT = $null }
if (!$DisablePointRelief) {
    $env:AIR_WORLD_POINT_ROOT = Join-Path $root 'assets/world/terrain/copernicus-dem-30m'
} else { $env:AIR_WORLD_POINT_ROOT = $null }
try {
    & node (Join-Path $PSScriptRoot 'static-server.mjs') $dist $Port $Address
    if ($LASTEXITCODE -ne 0) { throw "HTTPS server exited with code $LASTEXITCODE" }
} finally {
    $env:AIR_TLS_PFX = $previousPfx
    $env:AIR_WORLD_DETAIL_ROOT = $previousDetailRoot
    $env:AIR_WORLD_POINT_ROOT = $previousPointRoot
    $env:AIR_LOCALHOST_ALIAS = $previousLocalhostAlias
}
