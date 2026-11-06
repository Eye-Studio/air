param(
    [Parameter(Mandatory = $true)][string]$Capture,
    [Parameter(Mandatory = $true)][ValidateSet('d3d12', 'vulkan')][string]$Backend,
    [Parameter(Mandatory = $true)]
    [ValidateSet('specularPrepare', 'specularExpand', 'specularLighting', 'specularSolarLighting', 'specularCompose')]
    [string]$Stage,
    [Parameter(Mandatory = $true)][string]$DawnModule,
    [Parameter(Mandatory = $true)][string]$OutputDirectory
)

$ErrorActionPreference = 'Stop'
$node = (Get-Command node -CommandType Application | Select-Object -First 1).Source
$script = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../../tools/dawn-capture-compile.mjs')).Path
$capturePath = (Resolve-Path -LiteralPath $Capture).Path
$modulePath = (Resolve-Path -LiteralPath $DawnModule).Path
$output = [IO.Path]::GetFullPath($OutputDirectory)
if (Test-Path -LiteralPath $output) { throw 'Use a fresh diagnostic output directory.' }
$null = New-Item -ItemType Directory -Path $output
$stdout = Join-Path $output 'stdout.log'
$stderr = Join-Path $output 'stderr.log'
$process = $null
$ownedPid = $null
$limit = $null
$failure = $null
$exitCode = $null
$outcome = 'compile-failed'
$samples = [Collections.Generic.List[object]]::new()
$timer = [Diagnostics.Stopwatch]::StartNew()
try {
    $arguments = @($script, $capturePath, $Backend, $Stage, $modulePath) |
        ForEach-Object { '"' + $_ + '"' }
    $process = Start-Process -FilePath $node -ArgumentList $arguments -WindowStyle Hidden `
        -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
    $ownedPid = $process.Id
    $null = $process.Handle
    Write-Output "Owned Dawn compile pid=$($process.Id) stage=$Stage backend=$Backend"
    while (-not $process.WaitForExit(1000)) {
        $process.Refresh()
        $free = (Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory * 1024L
        $process.Refresh()
        if ($process.HasExited) { break }
        $samples.Add([pscustomobject]@{
            seconds = $timer.Elapsed.TotalSeconds
            workingSetBytes = $process.WorkingSet64
            privateBytes = $process.PrivateMemorySize64
            freePhysicalBytes = $free
        })
        if ($process.WorkingSet64 -gt 6GB) { $limit = 'working-set' }
        elseif ($free -lt 4GB) { $limit = 'free-memory' }
        elseif ($timer.Elapsed.TotalSeconds -ge 120) { $limit = 'wall-time' }
        if ($limit) { $outcome = 'limit-stopped'; break }
    }
    if (-not $limit) {
        $process.WaitForExit()
        $exitCode = $process.ExitCode
        $records = @(Get-Content -LiteralPath $stdout | Where-Object { $_.StartsWith('{') } |
            ForEach-Object { ConvertFrom-Json $_ })
        if ($exitCode -eq 0 -and $records.Count -eq 2 -and
            $records[0].event -eq 'provenance' -and $records[0].backend -eq $Backend -and
            $records[0].stage -eq $Stage -and $records[0].selectedCodeSHA256 -match '^[a-f0-9]{64}$' -and
            $records[1].ok -eq $true -and $records[1].compileOnly -eq $true -and
            $records[1].image -eq $false -and $null -eq $records[1].fps -and
            $records[1].adapterInfo.isFallbackAdapter -eq $false -and
            @($records[1].errors).Count -eq 0) { $outcome = 'compiled' }
    }
} catch { $failure = $_.Exception.Message }
finally {
    # This Process handle belongs only to this diagnostic, never the user's apps.
    if ($process) {
        $process.Refresh()
        if (-not $process.HasExited) { $process.Kill(); $process.WaitForExit() }
        $exitCode = $process.ExitCode
    }
    $timer.Stop()
    [pscustomobject]@{
        stage = $Stage; backend = $Backend; outcome = $outcome; limit = $limit
        processId = $ownedPid; nodePath = $node
        exitCode = $exitCode; failure = $failure; durationSeconds = $timer.Elapsed.TotalSeconds
        timeoutSeconds = 120; maxWorkingSetMiB = 6144; minFreeMemoryMiB = 4096
        compileOnly = $true; image = $false; fps = $null; samples = $samples.ToArray()
    } | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $output 'report.json') -Encoding utf8
    Write-Output "Outcome=$outcome limit=$limit seconds=$($timer.Elapsed.TotalSeconds)"
}
if ($outcome -ne 'compiled') { exit 1 }
