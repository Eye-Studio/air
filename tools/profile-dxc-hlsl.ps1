[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$SourceDirectory,
    [Parameter(Mandatory=$true)][string]$OutputDirectory,
    [Parameter(Mandatory=$true)][string]$DxcPath,
    [switch]$ValidateOnly
)
$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSVersion.Major -lt 7) { throw 'PowerShell 7 is required for argument-safe process launch' }
if (-not [IO.Path]::IsPathFullyQualified($OutputDirectory)) { throw 'A new absolute output directory is required' }
if (Test-Path -LiteralPath $OutputDirectory) { throw 'Output directory already exists' }
$sourceRoot = (Resolve-Path -LiteralPath $SourceDirectory).Path
$compiler = Get-Item -LiteralPath $DxcPath
if ($compiler.PSIsContainer -or $compiler.Name -ine 'dxc.exe') { throw 'An installed dxc.exe is required' }
$source = Get-Item -LiteralPath (Join-Path $sourceRoot 'specularSolarLighting.hlsl')
$requestFile = Get-Item -LiteralPath (Join-Path $sourceRoot 'specularSolarLighting.request.json')
if ($source.PSIsContainer -or $source.Length -lt 1 -or $source.Length -gt 4194304 -or $requestFile.Length -gt 1048576) { throw 'Artifact input budget exceeded' }
$request = Get-Content -LiteralPath $requestFile.FullName -Raw | ConvertFrom-Json
if ($request.schema -ne 1 -or $request.kind -cne 'dx12-hlsl-request' -or $request.sourceBytes -ne $source.Length) { throw 'Invalid captured compiler request' }
$nativeArguments = @($request.arguments)
if ($nativeArguments.Count -lt 1 -or $nativeArguments.Count -gt 64 -or $nativeArguments[0] -cne 'specularSolarLighting') { throw 'Expected selected virtual source name' }
foreach ($argument in $nativeArguments) {
    if ($argument -isnot [string] -or $argument.Length -lt 1 -or [Text.Encoding]::UTF8.GetByteCount($argument) -gt 4096) { throw 'Invalid compiler argument' }
    if ($argument -match '^-(?:Fo|Fc|Fd|ftime-|P|Fre|Fh|Fe)' ) { throw 'Captured request already contains an output/profiling option' }
}
if ($nativeArguments.Count -notin @(10,12) -or $nativeArguments[1] -cne '-E' -or $nativeArguments[2] -cnotmatch '^[A-Za-z_][A-Za-z0-9_]*$' -or
    $nativeArguments[3] -cne '-T' -or $nativeArguments[4] -cnotmatch '^cs_6_[0-9]+$' -or
    $nativeArguments[5] -cne '-HV' -or $nativeArguments[6] -cne '2018' -or
    $nativeArguments[7] -cne '-no-warnings' -or $nativeArguments[8] -cne '-Ges' -or $nativeArguments[9] -cne '-Vd' -or
    ($nativeArguments.Count -eq 12 -and ($nativeArguments[10] -cne '-Zi' -or $nativeArguments[11] -cne '-Od'))) {
    throw 'Only the exact native selected compute-request argument shape is accepted'
}
if ($ValidateOnly) { Write-Output 'Captured HLSL request admitted; no directory, process or output created'; return }

# Preserve the native virtual filename as the CLI input, in a newly owned directory.
$output = (New-Item -ItemType Directory -Path $OutputDirectory -ErrorAction Stop).FullName
[IO.File]::Copy($source.FullName, (Join-Path $output 'specularSolarLighting'), $false)
$arguments = $nativeArguments + @('-ftime-report', "-ftime-trace=$(Join-Path $output 'dxc-time-trace.json')",
    '-Fo', (Join-Path $output 'shader.dxil'), '-Fc', (Join-Path $output 'shader.asm'))
$start = [Diagnostics.ProcessStartInfo]::new()
$start.FileName = $compiler.FullName
$start.WorkingDirectory = $output
$start.UseShellExecute = $false
$start.CreateNoWindow = $true
$start.RedirectStandardOutput = $true
$start.RedirectStandardError = $true
foreach ($argument in $arguments) { $start.ArgumentList.Add($argument) }
$process = [Diagnostics.Process]::new()
$process.StartInfo = $start
$stdout = $null
$stderr = $null
$started = $false
$watch = [Diagnostics.Stopwatch]::StartNew()
try {
    $stdout = [IO.File]::Open((Join-Path $output 'stdout.log'), [IO.FileMode]::CreateNew, [IO.FileAccess]::Write)
    $stderr = [IO.File]::Open((Join-Path $output 'stderr.log'), [IO.FileMode]::CreateNew, [IO.FileAccess]::Write)
    if (-not $process.Start()) { throw 'DXC did not start' }
    $started = $true
    $outTask = $process.StandardOutput.BaseStream.CopyToAsync($stdout)
    $errTask = $process.StandardError.BaseStream.CopyToAsync($stderr)
    while (-not $process.WaitForExit(100)) {
        foreach ($task in @($outTask,$errTask)) {
            if ($task.IsFaulted) { throw $task.Exception.GetBaseException() }
            if ($task.IsCanceled) { throw 'Compiler output drain cancelled' }
        }
    }
    [void]$outTask.GetAwaiter().GetResult()
    [void]$errTask.GetAwaiter().GetResult()
    $watch.Stop()
    $exitCode = $process.ExitCode
} finally {
    try {
        if ($started -and -not $process.HasExited) {
            $process.Kill($true)
            if (-not $process.WaitForExit(5000)) { throw "Failed to reap owned DXC process $($process.Id)" }
        }
    } finally {
        if ($null -ne $stdout) { $stdout.Dispose() }
        if ($null -ne $stderr) { $stderr.Dispose() }
        $process.Dispose()
    }
}
if ($exitCode -ne 0) { throw "DXC exited with code $exitCode; partial artifacts retained" }
$files = @()
foreach ($name in @('specularSolarLighting','shader.dxil','shader.asm','dxc-time-trace.json','stdout.log','stderr.log')) {
    $file = Get-Item -LiteralPath (Join-Path $output $name)
    if ($file.Length -gt 67108864 -or ($name -notin @('stdout.log','stderr.log') -and $file.Length -lt 1)) { throw "Invalid output extent: $name" }
    $files += [ordered]@{name=$name;bytes=$file.Length;sha256=(Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant()}
}
$trace = Get-Content -LiteralPath (Join-Path $output 'dxc-time-trace.json') -Raw | ConvertFrom-Json
if (-not $trace.traceEvents -or $trace.traceEvents.Count -lt 1) { throw 'No compiler time-trace events' }
$metadata = [ordered]@{
    schema=1;kind='dxc-hlsl-time-profile';scope='Standalone CLI profile; source/arguments preserved, working directory and profiling outputs differ; not Chrome or a speedup'
    compiler=$compiler.FullName;compilerSha256=(Get-FileHash -LiteralPath $compiler.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    sourceSha256=(Get-FileHash -LiteralPath $source.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    requestSha256=(Get-FileHash -LiteralPath $requestFile.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    nativeArguments=$nativeArguments;arguments=$arguments;wallMilliseconds=$watch.Elapsed.TotalMilliseconds;exitCode=$exitCode;files=$files
}
$json = $metadata | ConvertTo-Json -Depth 10
$manifest = [IO.File]::Open((Join-Path $output 'profile.json'), [IO.FileMode]::CreateNew, [IO.FileAccess]::Write)
try { $bytes=[Text.Encoding]::UTF8.GetBytes($json);$manifest.Write($bytes,0,$bytes.Length) } finally { $manifest.Dispose() }
Write-Output "DXC profile complete: $output ($($watch.Elapsed.TotalMilliseconds) ms); not a renderer performance gate"
