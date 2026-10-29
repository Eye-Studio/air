#Requires -Version 7.0
[CmdletBinding()]
param(
    [string]$Address = '192.168.2.80',
    [string]$TlsDirectory = "$env:LOCALAPPDATA\Air\tls",
    [ValidateRange(1, 365)][int]$ValidityDays = 365
)
$ErrorActionPreference = 'Stop'
$ip = [System.Net.IPAddress]::Parse($Address)
$directory = [System.IO.Path]::GetFullPath($TlsDirectory)
$pfx = Join-Path $directory 'air-lan.pfx'
$public = Join-Path $directory 'air-lan.cer'
if (Test-Path -LiteralPath $public) {
    $old = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new($public)
    try {
        if ($old.NotAfter -gt [DateTime]::Now -and $old.NotBefore -le [DateTime]::Now) {
            throw 'Existing certificate is still valid; renewal is not needed.'
        }
    } finally { $old.Dispose() }
}
New-Item -ItemType Directory -Path $directory -Force | Out-Null
$stamp = [DateTime]::UtcNow.ToString('yyyyMMdd-HHmmss-fffffff')
foreach ($path in @($pfx, $public)) {
    if (Test-Path -LiteralPath $path) {
        Copy-Item -LiteralPath $path -Destination "$path.$stamp.backup"
    }
}
# Ephemeral software key; no enrollment service, personal-store import or CA capability.
$rsa = [System.Security.Cryptography.RSA]::Create(2048)
$certificate = $null
try {
    $request = [System.Security.Cryptography.X509Certificates.CertificateRequest]::new(
        "CN=Air LAN $ip", $rsa, [System.Security.Cryptography.HashAlgorithmName]::SHA256,
        [System.Security.Cryptography.RSASignaturePadding]::Pkcs1)
    $request.CertificateExtensions.Add([System.Security.Cryptography.X509Certificates.X509BasicConstraintsExtension]::new($false, $false, 0, $true))
    $usage = [System.Security.Cryptography.X509Certificates.X509KeyUsageFlags]::DigitalSignature -bor [System.Security.Cryptography.X509Certificates.X509KeyUsageFlags]::KeyEncipherment
    $request.CertificateExtensions.Add([System.Security.Cryptography.X509Certificates.X509KeyUsageExtension]::new($usage, $true))
    $purposes = [System.Security.Cryptography.OidCollection]::new()
    [void]$purposes.Add([System.Security.Cryptography.Oid]::new('1.3.6.1.5.5.7.3.1'))
    $request.CertificateExtensions.Add([System.Security.Cryptography.X509Certificates.X509EnhancedKeyUsageExtension]::new($purposes, $false))
    $names = [System.Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder]::new()
    $names.AddIpAddress($ip)
    $names.AddDnsName('localhost')
    $request.CertificateExtensions.Add($names.Build())
    $certificate = $request.CreateSelfSigned([DateTimeOffset]::Now.AddMinutes(-5), [DateTimeOffset]::Now.AddDays($ValidityDays))
    [System.IO.File]::WriteAllBytes($pfx, $certificate.Export([System.Security.Cryptography.X509Certificates.X509ContentType]::Pfx, ''))
    [System.IO.File]::WriteAllBytes($public, $certificate.Export([System.Security.Cryptography.X509Certificates.X509ContentType]::Cert))
    [pscustomobject]@{
        Subject = $certificate.Subject
        NotAfter = $certificate.NotAfter
        Thumbprint = $certificate.Thumbprint
        Certificate = $public
        TrustInstalled = $false
    }
} finally {
    if ($certificate) { $certificate.Dispose() }
    $rsa.Dispose()
}
