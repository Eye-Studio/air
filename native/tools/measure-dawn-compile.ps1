param(
    [Parameter(Mandatory = $true)][string]$Capture,
    [Parameter(Mandatory = $true)][ValidateSet('d3d12', 'vulkan')][string]$Backend,
    [Parameter(Mandatory = $true)]
    [ValidateSet('specularPrepare', 'specularExpand', 'specularLighting', 'specularSolarLighting', 'specularCompose', 'bodyQuery')]
    [string]$Stage,
    [Parameter(Mandatory = $true)][string]$DawnModule,
    [Parameter(Mandatory = $true)][string]$OutputDirectory,
    [switch]$DumpShaders,
    [switch]$RootContext,
    [string]$OriginalCapture,
    [string]$RayDump
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'compile-memory.ps1')
if ($DumpShaders -and $Backend -ne 'd3d12') { throw 'Shader dump requires d3d12.' }
$runtimeQa = -not [string]::IsNullOrEmpty($OriginalCapture) -or -not [string]::IsNullOrEmpty($RayDump)
if ($RootContext -and (-not $DumpShaders -or $Backend -ne 'd3d12' -or $Stage -ne 'bodyQuery' -or $runtimeQa)) {
    throw 'Root context diagnostic requires a bodyQuery/d3d12 shader dump only.'
}
if ($runtimeQa -and ($Stage -ne 'bodyQuery' -or $Backend -ne 'd3d12' -or $DumpShaders -or
    [string]::IsNullOrEmpty($OriginalCapture) -or [string]::IsNullOrEmpty($RayDump))) {
    throw 'Body query execution requires bodyQuery/d3d12, both original capture and rays, and no dump.'
}
$node = (Get-Command node -CommandType Application | Select-Object -First 1).Source
$script = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../../tools/dawn-capture-compile.mjs')).Path
$capturePath = (Resolve-Path -LiteralPath $Capture).Path
$modulePath = (Resolve-Path -LiteralPath $DawnModule).Path
if ($runtimeQa) {
    $script = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../../tools/body-query-dawn-qa.mjs')).Path
    $originalPath = (Resolve-Path -LiteralPath $OriginalCapture).Path
    $rayPath = (Resolve-Path -LiteralPath $RayDump).Path
}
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
$outcome = if ($runtimeQa) { 'qa-failed' } else { 'compile-failed' }
$samples = [Collections.Generic.List[object]]::new()
$timer = [Diagnostics.Stopwatch]::StartNew()
try {
    $childArguments = @($script, $capturePath, $Backend, $Stage, $modulePath)
    if ($runtimeQa) { $childArguments = @($script, $capturePath, $originalPath, $rayPath, $modulePath, $output) }
    if ($DumpShaders) { $childArguments += '--dump-shaders' }
    if ($RootContext) { $childArguments += '--root-context' }
    $arguments = $childArguments |
        ForEach-Object { '"' + $_ + '"' }
    $process = Start-Process -FilePath $node -ArgumentList $arguments -WindowStyle Hidden `
        -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
    $ownedPid = $process.Id
    $null = $process.Handle
    Write-Output "Owned Dawn job pid=$($process.Id) stage=$Stage backend=$Backend"
    while (-not $process.WaitForExit(1000)) {
        $process.Refresh()
        $free = Get-AirAvailablePhysicalMemory
        $process.Refresh()
        if ($process.HasExited) { break }
        $samples.Add([pscustomobject]@{
            seconds = $timer.Elapsed.TotalSeconds
            workingSetBytes = $process.WorkingSet64
            privateBytes = $process.PrivateMemorySize64
            freePhysicalBytes = $free
        })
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
        $recordLog = if ($DumpShaders) { $stderr } else { $stdout }
        $records = @(Get-Content -LiteralPath $recordLog | Where-Object { $_.StartsWith('{"event":') -or $_.StartsWith('{"ok":') } |
            ForEach-Object { ConvertFrom-Json $_ })
        if ($exitCode -eq 0 -and $records.Count -eq 2 -and
            $records[0].event -eq 'provenance' -and $records[0].backend -eq $Backend -and
            $records[0].stage -eq $Stage -and $records[0].selectedCodeSHA256 -match '^[a-f0-9]{64}$' -and
            $records[0].dumpShaders -is [bool] -and $records[1].dumpShaders -is [bool] -and
            $records[0].dumpShaders -eq [bool]$DumpShaders -and $records[1].dumpShaders -eq [bool]$DumpShaders -and
            (($runtimeQa -and $records[0].sourceMode -eq 'body-query-runtime-qa' -and $records[1].sourceMode -eq 'body-query-runtime-qa' -and
              $records[0].entryPoint -eq 'bodyQueryMain' -and $records[0].compileOnly -eq $false -and $records[1].compileOnly -eq $false -and
              $records[1].numericVerified -is [bool] -and $records[1].changedInputsVerified -is [bool] -and $records[1].omissionVerified -is [bool] -and
              $records[1].numericVerified -eq $true -and $records[1].changedInputsVerified -eq $true -and
              $records[1].omissionVerified -eq $true -and $records[1].queryCount -is [int] -and
              $records[1].queryCount -gt 0 -and $records[1].queryCount -le 65536 -and
              $records[1].mismatches -eq 0 -and $records[1].nonfinite -eq 0 -and
              $records[1].changedMisses -eq $records[1].queryCount -and
              $records[1].omittedPoison -eq $records[1].queryCount -and $records[1].positiveRoots -gt 0) -or
             (-not $runtimeQa -and $records[1].compileOnly -eq $true -and (
             ($Stage -eq 'bodyQuery' -and $records[0].entryPoint -eq 'bodyQueryMain' -and
              $records[0].sourceMode -eq $(if ($RootContext) { 'body-query-root-context' } else { 'body-query-prototype' }) -and
              $records[1].sourceMode -eq $(if ($RootContext) { 'body-query-root-context' } else { 'body-query-prototype' })) -or
             ($Stage -ne 'bodyQuery' -and $records[0].entryPoint -eq 'specularMain' -and
              $records[0].sourceMode -eq 'captured-stage' -and $records[1].sourceMode -eq 'captured-stage')))) -and
            $records[0].compileOnly -is [bool] -and $records[1].compileOnly -is [bool] -and
            $records[1].ok -is [bool] -and $records[1].ok -eq $true -and
            $records[1].image -is [bool] -and $records[1].image -eq $false -and $null -eq $records[1].fps -and
            $records[1].adapterInfo.isFallbackAdapter -is [bool] -and $records[1].adapterInfo.isFallbackAdapter -eq $false -and
            @($records[1].errors).Count -eq 0) { $outcome = if ($runtimeQa) { 'queries-verified' } else { 'compiled' } }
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
        dumpShaders = [bool]$DumpShaders; maxLogMiB = 16
        exitCode = $exitCode; failure = $failure; durationSeconds = $timer.Elapsed.TotalSeconds
        timeoutSeconds = 120; maxWorkingSetMiB = 6144; minFreeMemoryMiB = 4096
        compileOnly = -not $runtimeQa; image = $false; fps = $null; samples = $samples.ToArray()
    } | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $output 'report.json') -Encoding utf8
    Write-Output "Outcome=$outcome limit=$limit seconds=$($timer.Elapsed.TotalSeconds)"
}
if ($outcome -notin @('compiled', 'queries-verified')) { exit 1 }
