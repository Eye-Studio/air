param(
    [Parameter(Mandatory = $true)][string]$DxcExecutable,
    [Parameter(Mandatory = $true)][string]$Hlsl,
    [Parameter(Mandatory = $true)][string]$OutputDirectory,
    [switch]$TimeReport,
    [switch]$TimeTrace
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'compile-memory.ps1')
$executable = (Resolve-Path -LiteralPath $DxcExecutable).Path
$source = (Resolve-Path -LiteralPath $Hlsl).Path
$directory = Split-Path -Parent $executable
$compiler = Join-Path $directory 'dxcompiler.dll'
$validator = Join-Path $directory 'dxil.dll'
if ((Get-Item -LiteralPath $source).Length -gt 2MB) { throw 'HLSL size limit exceeded.' }
$output = [IO.Path]::GetFullPath($OutputDirectory)
if (Test-Path -LiteralPath $output) { throw 'Use a fresh output directory.' }
$null = New-Item -ItemType Directory -Path $output
$object = Join-Path $output 'shader.dxil'
$stdout = Join-Path $output 'stdout.log'
$stderr = Join-Path $output 'stderr.log'
$arguments = @($source, '-T', 'cs_6_8', '-E', 'dawn_entry_point', '-O3', '-Zpr', '-Gis',
    '-HV', '2021', '-opt-disable', 'structurize-loop-exits-for-unroll', '-Fo', $object)
if ($TimeReport) { $arguments += '-ftime-report' }
if ($TimeTrace) { $arguments += ('-ftime-trace=' + (Join-Path $output 'time-trace.json')) }
$provenance = [ordered]@{
    executableSHA256 = (Get-FileHash -LiteralPath $executable).Hash
    compilerSHA256 = (Get-FileHash -LiteralPath $compiler).Hash
    validatorSHA256 = (Get-FileHash -LiteralPath $validator).Hash
    sourceSHA256 = (Get-FileHash -LiteralPath $source).Hash
    arguments = $arguments
    timeReport = [bool]$TimeReport
    timeTrace = [bool]$TimeTrace
}
$provenance | ConvertTo-Json -Depth 3 | Set-Content -LiteralPath (Join-Path $output 'provenance.json') -Encoding utf8
$process = $null
$limit = $null
$failure = $null
$exitCode = $null
$outcome = 'compile-failed'
$samples = [Collections.Generic.List[object]]::new()
$timer = [Diagnostics.Stopwatch]::StartNew()
try {
    $quoted = $arguments | ForEach-Object { '"' + $_ + '"' }
    $process = Start-Process -FilePath $executable -ArgumentList $quoted -WindowStyle Hidden `
        -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
    $null = $process.Handle
    Write-Output "Owned DXC source compile pid=$($process.Id)"
    while (-not $process.WaitForExit(1000)) {
        $free = Get-AirAvailablePhysicalMemory
        $process.Refresh()
        if ($process.HasExited) { break }
        $samples.Add([pscustomobject]@{ seconds = $timer.Elapsed.TotalSeconds
            workingSetBytes = $process.WorkingSet64; freePhysicalBytes = $free })
        $logBytes = ((Get-Item -LiteralPath $stdout,$stderr).Length | Measure-Object -Sum).Sum
        if ($logBytes -gt 16MB) { $limit = 'log-size' }
        elseif ($process.WorkingSet64 -gt 6GB) { $limit = 'working-set' }
        elseif ($free -lt 4GB) { $limit = 'free-memory' }
        elseif ($timer.Elapsed.TotalSeconds -ge 120) { $limit = 'wall-time' }
        if ($limit) { $outcome = 'limit-stopped'; break }
    }
    if (-not $limit) {
        $process.WaitForExit()
        $exitCode = $process.ExitCode
        $logBytes = ((Get-Item -LiteralPath $stdout,$stderr).Length | Measure-Object -Sum).Sum
        if ($logBytes -gt 16MB) { $limit = 'log-size'; $outcome = 'limit-stopped'; throw 'Diagnostic log size limit exceeded.' }
        if ($exitCode -eq 0 -and (Test-Path -LiteralPath $object) -and (Get-Item -LiteralPath $object).Length -gt 0) { $outcome = 'compiled' }
    }
} catch { $failure = $_.Exception.Message }
finally {
    if ($process) {
        $process.Refresh()
        if (-not $process.HasExited) { $process.Kill(); $process.WaitForExit() }
        $exitCode = $process.ExitCode
    }
    $timer.Stop()
    [pscustomobject]@{ outcome = $outcome; limit = $limit; failure = $failure; exitCode = $exitCode
        durationSeconds = $timer.Elapsed.TotalSeconds; timeoutSeconds = 120; maxWorkingSetMiB = 6144
        minFreeMemoryMiB = 4096; maxLogMiB = 16; timeReport = [bool]$TimeReport; timeTrace = [bool]$TimeTrace
        compileOnly = $true; image = $false; fps = $null; samples = $samples.ToArray()
    } | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $output 'report.json') -Encoding utf8
    Write-Output "Outcome=$outcome seconds=$($timer.Elapsed.TotalSeconds)"
}
if ($outcome -ne 'compiled') { exit 1 }
