[CmdletBinding(DefaultParameterSetName = 'Target')]
param(
    [Parameter(Mandatory, ParameterSetName = 'Self')][switch]$SelfTest,
    [Parameter(Mandatory, ParameterSetName = 'Target')][ValidateRange(1, 2147483647)][int]$TargetId,
    [string]$Output,
    [ValidateRange(0, 120)][int]$DurationSeconds = 0,
    [ValidateRange(100, 2000)][int]$IntervalMilliseconds = 200
)
$ErrorActionPreference = 'Stop'
if (-not $IsWindows -or -not [Environment]::Is64BitProcess) { throw 'Windows x64 PowerShell required' }
if ($Output -and (-not [IO.Path]::IsPathFullyQualified($Output) -or (Test-Path -LiteralPath $Output))) {
    throw 'Output must be a new absolute file'
}
if ($Output -and -not (Test-Path -LiteralPath ([IO.Path]::GetDirectoryName($Output)) -PathType Container)) {
    throw 'Output parent directory must already exist'
}
if ($SelfTest) { $TargetId = $PID }
if ($SelfTest -and $DurationSeconds) { throw 'Self-test cannot start an external sampling series' }
$target = Get-Process -Id $TargetId
$creation = $target.StartTime.ToUniversalTime().ToFileTimeUtc()
if (-not $SelfTest) {
    $native = Get-CimInstance Win32_Process -Filter "ProcessId=$TargetId"
    if ($target.ProcessName -ne 'chrome' -or $native.CommandLine -notmatch '(?:^|\s)--type=gpu-process(?:\s|$)') {
        throw 'Only an explicitly selected existing Chrome GPU process is allowed'
    }
    $cimCreation = $native.CreationDate.ToUniversalTime().ToFileTimeUtc()
    $confirmed = Get-Process -Id $TargetId
    # CIM timestamps have microsecond precision; the process API has 100 ns units.
    if ([math]::Abs([decimal]$creation - [decimal]$cimCreation) -gt 9 -or
        $confirmed.StartTime.ToUniversalTime().ToFileTimeUtc() -ne $creation -or $confirmed.ProcessName -ne 'chrome') {
        throw 'GPU process role/creation identity changed during admission'
    }
}
Add-Type -Path (Join-Path $PSScriptRoot 'windows-pss-preflight.cs')
$report = if ($SelfTest) { [AirDiagnostics.PssPreflight]::SelfTest() }
    elseif ($DurationSeconds) { [AirDiagnostics.PssPreflight]::Collect($TargetId, $creation, $DurationSeconds * 1000, $IntervalMilliseconds) }
    else { [AirDiagnostics.PssPreflight]::Probe($TargetId, $creation) }
$json = $report | ConvertTo-Json -Depth 7
if ($Output) {
    $stream = [IO.File]::Open($Output, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
    try { $bytes = [Text.Encoding]::UTF8.GetBytes($json); $stream.Write($bytes, 0, $bytes.Length) } finally { $stream.Dispose() }
}
$json
if ($report.Status -notin @('SNAPSHOT_OBSERVED', 'CONTEXT_SERIES_OBSERVED')) { exit 2 }
