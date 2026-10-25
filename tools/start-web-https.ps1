[CmdletBinding()]
param(
    [string]$Address = '192.168.2.80',
    [int]$Port = 4173,
    [string]$TlsDirectory = "$env:LOCALAPPDATA\Air\tls"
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
$env:AIR_TLS_PFX = $pfx
try {
    & node (Join-Path $PSScriptRoot 'static-server.mjs') $dist $Port $Address
    if ($LASTEXITCODE -ne 0) { throw "HTTPS server exited with code $LASTEXITCODE" }
} finally { $env:AIR_TLS_PFX = $previousPfx }
