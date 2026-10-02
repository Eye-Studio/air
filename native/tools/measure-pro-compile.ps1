param(
    [Parameter(Mandatory = $true)][string]$TestExecutable,
    [Parameter(Mandatory = $true)]
    [ValidateSet('trace', 'direct', 'resolve', 'glass', 'specular', 'glossy', 'indirect', 'atmosphere', 'output', 'outputDof')]
    [string]$Pass,
    [Parameter(Mandatory = $true)][string]$OutputDirectory,
    [ValidateRange(1, 600)][int]$TimeoutSeconds = 120,
    [ValidateRange(128, 16384)][int]$MaxWorkingSetMiB = 6144,
    [ValidateRange(1024, 16384)][int]$MinFreeMemoryMiB = 4096
)

$ErrorActionPreference = 'Stop'
$executable = (Resolve-Path -LiteralPath $TestExecutable).Path
$output = [IO.Path]::GetFullPath($OutputDirectory)
if (Test-Path -LiteralPath $output) {
    throw 'Use a fresh output directory; existing diagnostic evidence must not be overwritten.'
}
$null = New-Item -ItemType Directory -Path $output
$stdout = Join-Path $output 'stdout.log'
$stderr = Join-Path $output 'stderr.log'
$oldPass = $env:AIR_PRO_COMPILE_PASS
$process = $null
$samples = [Collections.Generic.List[object]]::new()
$timer = [Diagnostics.Stopwatch]::StartNew()
$outcome = 'failed'
$limit = $null
$exitCode = $null
$failure = $null
try {
    $env:AIR_PRO_COMPILE_PASS = $Pass
    $process = Start-Process -FilePath $executable -ArgumentList @(
        'gfx::pro::tests::compile_cached_pro_on_vulkan', '--ignored', '--nocapture'
    ) -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
    # Retain the handle before exit so Windows PowerShell can read ExitCode.
    $null = $process.Handle
    Write-Output "Probe pid=$($process.Id) pass=$Pass"
    while (-not $process.HasExited) {
        Start-Sleep -Milliseconds 500
        $process.Refresh()
        if ($process.HasExited) { break }
        $free = (Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory * 1024L
        $process.Refresh()
        if ($process.HasExited) { break }
        $samples.Add([pscustomobject]@{
            seconds = $timer.Elapsed.TotalSeconds
            workingSetBytes = $process.WorkingSet64
            privateBytes = $process.PrivateMemorySize64
            freePhysicalBytes = $free
        })
        if ($process.WorkingSet64 -gt ($MaxWorkingSetMiB * 1MB)) {
            $limit = 'process-working-set'
        } elseif ($free -lt ($MinFreeMemoryMiB * 1MB)) {
            $limit = 'system-free-memory'
        } elseif ($timer.Elapsed.TotalSeconds -ge $TimeoutSeconds) {
            $limit = 'wall-time'
        }
        if ($null -ne $limit) {
            $outcome = 'limit-stopped'
            break
        }
    }
    if ($null -eq $limit) {
        $process.WaitForExit()
        $exitCode = $process.ExitCode
        # A mistyped/stale binary can exit zero after selecting zero tests.
        $log = Get-Content -LiteralPath $stdout -Raw
        $accepted = $log -match "PASS production Pro single-pass id=$([regex]::Escape($Pass)):" -and
            $log -match 'test result: ok\. 1 passed;'
        if ($exitCode -eq 0 -and $accepted) { $outcome = 'passed' }
    }
} catch {
    $failure = $_.Exception.Message
} finally {
    # Never enumerate/kill unrelated applications. This Process owns only our test.
    if ($null -ne $process) {
        $process.Refresh()
        if (-not $process.HasExited) {
            $process.Kill()
            $process.WaitForExit()
        }
        $exitCode = $process.ExitCode
    }
    $env:AIR_PRO_COMPILE_PASS = $oldPass
    $timer.Stop()
    $report = [pscustomobject]@{
        pass = $Pass; executable = $executable; pid = $(if ($process) { $process.Id } else { $null })
        outcome = $outcome; limit = $limit; exitCode = $exitCode; failure = $failure
        durationSeconds = $timer.Elapsed.TotalSeconds
        timeoutSeconds = $TimeoutSeconds; maxWorkingSetMiB = $MaxWorkingSetMiB
        minFreeMemoryMiB = $MinFreeMemoryMiB; samples = $samples.ToArray()
    }
    $report | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $output 'report.json') -Encoding UTF8
    Write-Output "Result=$outcome limit=$limit seconds=$($timer.Elapsed.TotalSeconds) output=$output"
}
if ($outcome -ne 'passed') { exit 1 }
