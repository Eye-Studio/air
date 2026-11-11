param(
    [Parameter(Mandatory = $true)][string]$Capture,
    [Parameter(Mandatory = $true)][string]$OriginalCapture,
    [Parameter(Mandatory = $true)][string]$RayDump,
    [Parameter(Mandatory = $true)][string]$DawnModule,
    [Parameter(Mandatory = $true)][string]$OutputDirectory,
    [switch]$BackendLabels,
    [switch]$FirstFused,
    [switch]$Standalone,
    [switch]$BodyProfile,
    [switch]$BodyContinuous,
    [switch]$ReliefTexture,
    [switch]$ReliefFrame,
    [switch]$ReliefRootContext,
    [switch]$ReliefQueryCounters,
    [switch]$ReliefSegmentObserver,
    [switch]$ReliefStepObserver,
    [switch]$DomainSkip,
    [switch]$DomainRecovery,
    [switch]$DomainCache,
    [switch]$DomainMasked,
    [switch]$ReliefCoreGrid,
    [switch]$CoreRectangle,
    [switch]$ReliefWorldDomain,
    [switch]$WorldRadial,
    [switch]$ObserverCoordinates,
    [switch]$ObserverSamples,
    [switch]$ObserverGeography,
    [string]$RootQueries
)
$ErrorActionPreference = 'Stop'
if ($BodyContinuous -and -not $BodyProfile) { throw 'BodyContinuous requires BodyProfile.' }
if ($BodyProfile -and (-not $Standalone -or $BackendLabels -or $FirstFused -or [string]::IsNullOrEmpty($RootQueries) -or
    $ReliefTexture -or $ReliefFrame -or $ReliefRootContext -or $ReliefQueryCounters -or $ReliefSegmentObserver -or $ReliefStepObserver -or $ReliefCoreGrid -or $ReliefWorldDomain)) {
    throw 'BodyProfile requires standalone pinned queries and no other transport.'
}
if ($DomainMasked -and -not ($Standalone -and $ReliefStepObserver -and $DomainSkip -and $DomainRecovery -and $DomainCache)) { throw 'DomainMasked requires full standalone domain cache chain.' }
if ($DomainCache -and -not ($Standalone -and $ReliefStepObserver -and $DomainSkip -and $DomainRecovery)) { throw 'DomainCache requires Standalone ReliefStepObserver DomainSkip DomainRecovery.' }
if ($DomainRecovery -and -not ($Standalone -and $ReliefStepObserver -and $DomainSkip)) { throw 'DomainRecovery requires Standalone ReliefStepObserver DomainSkip.' }
if ($DomainSkip -and -not ($Standalone -and $ReliefStepObserver)) { throw 'DomainSkip requires Standalone ReliefStepObserver.' }
if ($CoreRectangle -and -not ($Standalone -and $ReliefCoreGrid)) { throw 'CoreRectangle requires Standalone ReliefCoreGrid.' }
if ($WorldRadial -and -not ($Standalone -and $ReliefWorldDomain)) { throw 'WorldRadial requires Standalone ReliefWorldDomain.' }
if ($ObserverGeography -and -not $ObserverSamples) { throw 'ObserverGeography requires ObserverSamples.' }
if ($ObserverSamples -and -not $ObserverCoordinates) { throw 'ObserverSamples requires ObserverCoordinates.' }
if ($ObserverCoordinates -and -not ($Standalone -and $ReliefSegmentObserver)) {
    throw 'ObserverCoordinates requires Standalone ReliefSegmentObserver.'
}
if ((($ReliefTexture -or $ReliefFrame -or $ReliefRootContext -or $ReliefQueryCounters -or $ReliefSegmentObserver -or $ReliefStepObserver -or $ReliefCoreGrid -or $ReliefWorldDomain) -and (-not $Standalone -or $BackendLabels -or $FirstFused -or [string]::IsNullOrEmpty($RootQueries))) -or
    (([int][bool]$ReliefTexture + [int][bool]$ReliefFrame + [int][bool]$ReliefRootContext + [int][bool]$ReliefQueryCounters + [int][bool]$ReliefSegmentObserver + [int][bool]$ReliefStepObserver + [int][bool]$ReliefCoreGrid + [int][bool]$ReliefWorldDomain) -gt 1) -or
    (-not ($BodyProfile -or $ReliefTexture -or $ReliefFrame -or $ReliefRootContext -or $ReliefQueryCounters -or $ReliefSegmentObserver -or $ReliefStepObserver -or $ReliefCoreGrid -or $ReliefWorldDomain) -and -not [string]::IsNullOrEmpty($RootQueries))) {
    throw 'Relief transport QA requires Standalone, RootQueries, and exactly one transport mode.'
}
$reliefQa = $BodyProfile -or $ReliefTexture -or $ReliefFrame -or $ReliefRootContext -or $ReliefQueryCounters -or $ReliefSegmentObserver -or $ReliefStepObserver -or $ReliefCoreGrid -or $ReliefWorldDomain
. (Join-Path $PSScriptRoot 'compile-memory.ps1')

. (Join-Path $PSScriptRoot 'owned-profiler-job.ps1')
function Test-AirDawnMarkerRuntime {
    param([Parameter(Mandatory = $true)][string]$DawnIndexPath)
    $index = Get-Item -LiteralPath (Resolve-Path -LiteralPath $DawnIndexPath).ProviderPath
    if ($index.PSIsContainer -or $index.Name -ine 'index.js') { throw 'Backend labels require the Dawn package index.js.' }
    $addon = Join-Path $index.DirectoryName 'dist/win32-x64/dawn.node'
    if (-not (Test-Path -LiteralPath $addon -PathType Leaf)) { throw 'Adjacent Dawn win32-x64 addon required for backend labels.' }
    $runtime = Join-Path ([IO.Path]::GetDirectoryName($addon)) 'WinPixEventRuntime.dll'
    if (-not (Test-Path -LiteralPath $runtime -PathType Leaf)) { throw 'Adjacent WinPixEventRuntime.dll required for backend labels.' }
    $expected = '81ADCFD8253C3489BE720DA7E30F16004DC9A1F02A8B418C6C3AEF4993032E6D'
    $hash = (Get-FileHash -LiteralPath $runtime -Algorithm SHA256).Hash
    if ($hash -ine $expected) { throw 'Backend-label PIX runtime SHA256 mismatch.' }
    $signature = Get-AuthenticodeSignature -LiteralPath $runtime
    if ($signature.Status -ne 'Valid' -or $null -eq $signature.SignerCertificate) {
        throw 'Backend-label PIX runtime requires a Valid Authenticode signature.'
    }
    $signer = $signature.SignerCertificate.GetNameInfo([Security.Cryptography.X509Certificates.X509NameType]::SimpleName, $false)
    if ($signer -cne 'Microsoft Corporation') { throw 'Backend-label PIX runtime signer must be Microsoft Corporation.' }
    return [pscustomobject]@{ dawnModulePath = $index.FullName; addonPath = $addon;
        path = $runtime; sha256 = $hash.ToUpperInvariant(); signatureStatus = 'Valid'; signer = $signer;
        validated = $true; runtimeLoadingVerified = $false }
}
$repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$resolvedDawnModule = (Resolve-Path -LiteralPath $DawnModule).ProviderPath
$markerRuntime = if ($BackendLabels) { Test-AirDawnMarkerRuntime -DawnIndexPath $resolvedDawnModule } else { $null }
$ngfx = if (-not $Standalone) {
    (Resolve-Path -LiteralPath 'C:/Program Files/NVIDIA Corporation/Nsight Graphics 2026.3.1/host/windows-desktop-nomad-x64/ngfx.exe').Path
} else { $null }
$node = (Get-Command node -CommandType Application | Select-Object -First 1).Source
$targetScript = if ($BodyProfile) { 'tools/body-query-profile-dawn.mjs' } elseif ($ReliefWorldDomain) { 'tools/relief-world-domain-dawn.mjs' } elseif ($ReliefCoreGrid) { 'tools/relief-core-grid-dawn.mjs' } elseif ($ReliefStepObserver) { 'tools/relief-step-observer-dawn.mjs' } elseif ($ReliefSegmentObserver) { 'tools/relief-segment-observer-dawn.mjs' } elseif ($reliefQa) { 'tools/relief-texture-dawn-qa.mjs' } else { 'tools/sky-query-color-dawn-qa.mjs' }
$targetArgs = @((Join-Path $repo $targetScript),
    (Resolve-Path -LiteralPath $Capture).Path, (Resolve-Path -LiteralPath $OriginalCapture).Path,
    (Resolve-Path -LiteralPath $RayDump).Path, $resolvedDawnModule)
$output = [IO.Path]::GetFullPath($OutputDirectory)
if (Test-Path -LiteralPath $output) { throw 'Fresh profiler output directory required.' }
$null = New-Item -ItemType Directory -Path $output
$qa = Join-Path $output 'qa'
$trace = Join-Path $output 'trace'
$null = New-Item -ItemType Directory -Path $qa, $trace
$targetArgs += $qa
if ($reliefQa) { $targetArgs += (Resolve-Path -LiteralPath $RootQueries).ProviderPath }
if ($BodyContinuous) { $targetArgs += '--continuous' }
if ($ReliefFrame) { $targetArgs += '--frame-uniform' }
if ($ReliefRootContext) { $targetArgs += '--root-context' }
if ($ReliefQueryCounters) { $targetArgs += '--query-counters' }
if ($ObserverCoordinates) { $targetArgs += '--coordinates' }
if ($ObserverSamples) { $targetArgs += '--samples' }
if ($ObserverGeography) { $targetArgs += '--geography' }
if ($WorldRadial) { $targetArgs += '--radial' }
if ($CoreRectangle) { $targetArgs += '--rectangle' }
if ($DomainSkip) { $targetArgs += $(if ($DomainMasked) { '--domain-masked' } elseif ($DomainCache) { '--domain-cache' } elseif ($DomainRecovery) { '--domain-recovery' } else { '--domain-skip' }) }
if ($BackendLabels) { $targetArgs += '--backend-labels' }
if ($FirstFused) { $targetArgs += '--first-fused' }
$arguments = @('--activity', 'GPU Trace Profiler', '--exe', $node, '--dir', $repo,
    '--args', (($targetArgs | ForEach-Object { '"' + $_ + '"' }) -join ' '),
    '--output-dir', $trace, '--no-timeout', '--start-after-submits', '1', '--limit-to-submits', '12',
    '--max-duration-ms', '100', '--trace-timeout', '60', '--architecture', 'Ampere GA10x',
    '--metric-set-name', 'Top-Level Triage', '--real-time-shader-profiler',
    '--pc-samples-per-pm-interval-per-sm', '4096', '--auto-export', '--set-gpu-clocks', 'unaltered',
    '--collect-screenshot', '0', '--disable-d3d12-debug-layer', '0')
if ($Standalone) { $ngfx = $node; $arguments = $targetArgs }
function Assert-AirProfilerCaps {
    if ($timer.Elapsed.TotalSeconds -gt 120) { throw 'Profiler wall cap.' }
    if ((Get-AirAvailablePhysicalMemory) -lt 4GB) { throw 'Profiler free-memory cap.' }
    $bytes = (Get-ChildItem -LiteralPath $output -File -Recurse | Measure-Object -Property Length -Sum).Sum
    if ($bytes -gt 256MB) { throw 'Profiler output cap.' }
}
$job = $null; $process = $null; $failure = $null; $exitCode = $null
$cleanupErrors = [Collections.Generic.List[string]]::new()
$timer = [Diagnostics.Stopwatch]::StartNew()
try {
    Assert-AirProfilerCaps
    $job = [AirOwnedProfilerJob]::new()
    $process = $job.StartSuspended($ngfx, [string[]]$arguments, $repo, (Join-Path $output 'stdout.log'), (Join-Path $output 'stderr.log'))
    Assert-AirProfilerCaps
    $process.Resume()
    Write-Output "Owned diagnostic pid=$($process.Id); job=6GiB wall=120s output=256MiB"
    while (-not $process.WaitForExit(500)) {
        Assert-AirProfilerCaps
    }
    Assert-AirProfilerCaps
    $exitCode = $process.ExitCode
} catch { $failure = $_.Exception.Message }
finally {
    if ($job) { try { $job.Dispose() } catch { $cleanupErrors.Add("Job close: $($_.Exception.Message)") } }
    if ($job) { foreach ($message in $job.CleanupErrors) { $cleanupErrors.Add($message) } }
    if ($process) {
        try { $process.Terminate() } catch { $cleanupErrors.Add("Owned process terminate: $($_.Exception.Message)") }
        try { if (-not $process.WaitForExit(5000)) { throw 'Owned process did not exit.' } } catch { $cleanupErrors.Add("Owned process wait: $($_.Exception.Message)") }
        try { $process.Dispose() } catch { $cleanupErrors.Add("Owned process close: $($_.Exception.Message)") }
    }
    try { Assert-AirProfilerCaps } catch { $cleanupErrors.Add("Final caps: $($_.Exception.Message)") }
}
$files = @()
try { $files = @(Get-ChildItem -LiteralPath $trace -File -Recurse | ForEach-Object {
    [pscustomobject]@{ name = [IO.Path]::GetRelativePath($trace, $_.FullName); bytes = $_.Length }
}) } catch { $cleanupErrors.Add("Trace inventory: $($_.Exception.Message)") }
$report = [pscustomobject]@{ profilerExit = $exitCode; failure = $failure; seconds = $timer.Elapsed.TotalSeconds;
    observerCoordinates = [bool]$ObserverCoordinates; observerSamples = [bool]$ObserverSamples;
    observerGeography = [bool]$ObserverGeography;
    backendLabels = [bool]$BackendLabels; markerRuntime = $markerRuntime;
    runMode = $(if ($Standalone) { 'standalone-dawn-qa' } else { 'nsight-capture' });
    diagnostic = $(if ($BodyProfile) { 'body-query-profile' } elseif ($ReliefWorldDomain) { 'relief-world-domain' } elseif ($ReliefCoreGrid) { 'relief-core-grid' } elseif ($ReliefStepObserver) { 'relief-step-observer' } elseif ($ReliefSegmentObserver) { 'relief-segment-observer' } elseif ($ReliefQueryCounters) { 'relief-query-counters' } elseif ($ReliefRootContext) { 'relief-root-context' } elseif ($ReliefFrame) { 'relief-frame-uniform' } elseif ($ReliefTexture) { 'relief-texture' } else { 'sky-query' });
    cleanupErrors = @($cleanupErrors); clockPolicy = 'unaltered'; files = $files;
    outputCapPolicy = '256MiB polled every 500ms plus preflight/final; not a filesystem quota';
    sourceAccepted = $false; ordinarySceneAccepted = $false; performanceAccepted = $false }
try { $report | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $output 'guard.json') -Encoding utf8 }
catch { $cleanupErrors.Add("Report write: $($_.Exception.Message)"); $report.cleanupErrors = @($cleanupErrors) }
$report | ConvertTo-Json -Depth 5
if ($failure -or $cleanupErrors.Count -or $exitCode -ne 0) { exit 1 }
