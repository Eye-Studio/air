import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Parse the real wrapper, then execute only its arguments and mocked owner scope.
// Never start ngfx, Node, or a GPU target. Real children only sleep/write text.
const probe = String.raw`
$ErrorActionPreference = 'Stop'
$tokens = $null; $errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($env:AIR_GUARD_PATH, [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw ($errors | Out-String) }
function Assignment($name) {
    $nodes = @($ast.FindAll({ param($n)
        $n -is [System.Management.Automation.Language.AssignmentStatementAst] -and
        $n.Left.Extent.Text -eq ('$' + $name)
    }.GetNewClosure(), $true))
    if ($name -eq 'arguments') { $nodes = @($nodes | Where-Object { $_.Right.Extent.Text.StartsWith('@(') }) }
    if ($nodes.Count -ne 1) { throw "Expected one assignment: $name" }
    return $nodes[0]
}
$repo = 'C:/mock repo'; $node = 'C:/mock node.exe'; $trace = 'C:/mock trace'
$targetArgs = @('C:/mock target.mjs', 'C:/input with spaces')
Invoke-Expression (Assignment 'arguments').Extent.Text
$flags = @($arguments)
$labelSwitch = @($ast.FindAll({ param($n)
    $n -is [System.Management.Automation.Language.IfStatementAst] -and
    $n.Clauses[0].Item1.Extent.Text -eq '$BackendLabels' -and
    $n.Clauses[0].Item2.Extent.Text.Contains("--backend-labels")
}, $true))
if ($labelSwitch.Count -ne 1) { throw 'Expected one backend-label switch' }
$BackendLabels = $true
Invoke-Expression $labelSwitch[0].Extent.Text
Invoke-Expression (Assignment 'arguments').Extent.Text
$labelledFlags = @($arguments)
$fusedSwitch = @($ast.FindAll({ param($n)
    $n -is [System.Management.Automation.Language.IfStatementAst] -and
    $n.Clauses[0].Item1.Extent.Text -eq '$FirstFused'
}, $true))
$standaloneSwitch = @($ast.FindAll({ param($n)
    $n -is [System.Management.Automation.Language.IfStatementAst] -and
    $n.Clauses[0].Item1.Extent.Text -eq '$Standalone' -and
    $n.Clauses[0].Item2.Extent.Text.Contains('$ngfx = $node')
}, $true))
if ($fusedSwitch.Count -ne 1 -or $standaloneSwitch.Count -ne 1) { throw 'Expected explicit fused/standalone switches' }
$FirstFused = $true; $Standalone = $true
Invoke-Expression $fusedSwitch[0].Extent.Text
Invoke-Expression $standaloneSwitch[0].Extent.Text
$standalonePlan = [pscustomobject]@{ executable = $ngfx; arguments = @($arguments) }
$modeGuard = @($ast.FindAll({ param($n)
    $n -is [System.Management.Automation.Language.IfStatementAst] -and
    $n.Extent.Text.Contains("throw 'Relief transport QA requires")
}, $true))
if ($modeGuard.Count -ne 1) { throw 'Expected one relief-mode guard' }
$modeCases = @(@('normal', $false, $false, $false, $false, $false, $false, ''),
    @('texture', $true, $false, $false, $true, $false, $false, 'queries.bin'),
    @('frame', $false, $true, $false, $true, $false, $false, 'queries.bin'),
    @('context', $false, $false, $true, $true, $false, $false, 'queries.bin'),
    @('counters', $false, $false, $false, $true, $false, $false, 'queries.bin'),
    @('counters-context', $false, $false, $true, $true, $false, $false, 'queries.bin'),
    @('counters-profiler', $false, $false, $false, $false, $false, $false, 'queries.bin'),
    @('observer', $false, $false, $false, $true, $false, $false, 'queries.bin'),
    @('observer-context', $false, $false, $true, $true, $false, $false, 'queries.bin'),
    @('observer-profiler', $false, $false, $false, $false, $false, $false, 'queries.bin'),
    @('stepobserver', $false, $false, $false, $true, $false, $false, 'queries.bin'),
    @('stepobserver-context', $false, $false, $true, $true, $false, $false, 'queries.bin'),
    @('stepobserver-profiler', $false, $false, $false, $false, $false, $false, 'queries.bin'),
    @('coregrid', $false, $false, $false, $true, $false, $false, 'queries.bin'),
    @('coregrid-context', $false, $false, $true, $true, $false, $false, 'queries.bin'),
    @('coregrid-profiler', $false, $false, $false, $false, $false, $false, 'queries.bin'),
    @('coregrid-stepobserver', $false, $false, $false, $true, $false, $false, 'queries.bin'),
    @('worlddomain', $false, $false, $false, $true, $false, $false, 'queries.bin'),
    @('worlddomain-context', $false, $false, $true, $true, $false, $false, 'queries.bin'),
    @('worlddomain-profiler', $false, $false, $false, $false, $false, $false, 'queries.bin'),
    @('worlddomain-coregrid', $false, $false, $false, $true, $false, $false, 'queries.bin'),
    @('context-plus-frame', $false, $true, $true, $true, $false, $false, 'queries.bin'),
    @('context-profiler', $false, $false, $true, $false, $false, $false, 'queries.bin'),
    @('two-transports', $true, $true, $false, $true, $false, $false, 'queries.bin'),
    @('profiler', $true, $false, $false, $false, $false, $false, 'queries.bin'),
    @('labels', $true, $false, $false, $true, $true, $false, 'queries.bin'),
    @('fused', $true, $false, $false, $true, $false, $true, 'queries.bin'),
    @('missing-queries', $true, $false, $false, $true, $false, $false, ''),
    @('orphan-queries', $false, $false, $false, $true, $false, $false, 'queries.bin')) | ForEach-Object {
    $name, $ReliefTexture, $ReliefFrame, $ReliefRootContext, $Standalone, $BackendLabels, $FirstFused, $RootQueries = $_
    $ReliefQueryCounters = $name.StartsWith('counters')
    $ReliefSegmentObserver = $name.StartsWith('observer')
    $ReliefStepObserver = $name.StartsWith('stepobserver') -or $name -eq 'coregrid-stepobserver'
    $ReliefCoreGrid = $name.StartsWith('coregrid') -or $name -eq 'worlddomain-coregrid'
    $ReliefWorldDomain = $name.StartsWith('worlddomain')
    $rejected = $false
    try { Invoke-Expression $modeGuard[0].Extent.Text } catch { $rejected = $true }
    [pscustomobject]@{ name = $name; rejected = $rejected }
}
$reportKeys = @((Assignment 'report').FindAll({ param($n)
    $n -is [System.Management.Automation.Language.HashtableAst]
}, $true)[0].KeyValuePairs | ForEach-Object { $_.Item1.Value })

$jobPath = Join-Path ([IO.Path]::GetDirectoryName($env:AIR_GUARD_PATH)) 'owned-profiler-job.ps1'
$jobAst = [System.Management.Automation.Language.Parser]::ParseFile($jobPath, [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw ($errors | Out-String) }
$addType = @($jobAst.FindAll({ param($n)
    $n -is [System.Management.Automation.Language.CommandAst] -and $n.GetCommandName() -eq 'Add-Type'
}, $true))
if ($addType.Count -ne 1) { throw 'Expected one C# declaration' }
$definition = $addType[0].CommandElements[-1].Value
Add-Type -TypeDefinition ($definition + @'
public static class AirGuardLayoutProbe {
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool QueryInformationJobObject(IntPtr job, int kind, IntPtr data, uint bytes, IntPtr returned);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool IsProcessInJob(IntPtr process, IntPtr job, out bool member);
    public static int Size(Type t) { return Marshal.SizeOf(t); }
    public static long Offset(Type t, string field) { return Marshal.OffsetOf(t, field).ToInt64(); }
    public static bool Contains(AirOwnedProfilerJob job, int pid) {
        var handle = (IntPtr)typeof(AirOwnedProfilerJob).GetField("handle",
            System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic).GetValue(job);
        using (var process = System.Diagnostics.Process.GetProcessById(pid)) {
            bool member;
            if (!IsProcessInJob(process.Handle, handle, out member)) throw new System.ComponentModel.Win32Exception();
            return member;
        }
    }
    public static long[] Configuration() {
        using (var job = new AirOwnedProfilerJob()) {
            var handle = (IntPtr)typeof(AirOwnedProfilerJob).GetField("handle",
                System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic).GetValue(job);
            var data = Marshal.AllocHGlobal(144);
            try {
                if (!QueryInformationJobObject(handle, 9, data, 144, IntPtr.Zero))
                    throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
                return new long[] { Marshal.ReadInt32(data, 16), Marshal.ReadInt64(data, 120) };
            } finally { Marshal.FreeHGlobal(data); }
        }
    }
}
'@)
$nested = [Reflection.BindingFlags]::NonPublic
$basic = [AirOwnedProfilerJob].GetNestedType('Basic', $nested)
$limits = [AirOwnedProfilerJob].GetNestedType('Limits', $nested)
$layout = [ordered]@{ pointer = [IntPtr]::Size;
    basic = [AirGuardLayoutProbe]::Size($basic);
    limits = [AirGuardLayoutProbe]::Size($limits);
    jobMemory = [AirGuardLayoutProbe]::Offset($limits, 'JobMemory') }

$caps = @($ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Assert-AirProfilerCaps' }, $true))
if ($caps.Count -ne 1) { throw 'Expected cap function' }
Invoke-Expression $caps[0].Extent.Text
$tries = @($ast.EndBlock.Statements | Where-Object { $_ -is [System.Management.Automation.Language.TryStatementAst] -and $_.Finally })
if ($tries.Count -ne 1) { throw 'Expected one owner try/finally' }
$owner = $tries[0]
$starts = @($owner.FindAll({ param($n)
    $n -is [System.Management.Automation.Language.InvokeMemberExpressionAst] -and
    $n.Static -and $n.Expression.Extent.Text -eq '[AirOwnedProfilerJob]' -and $n.Member.Value -eq 'new'
}, $true))
if ($starts.Count -ne 1) { throw 'Refuse to execute scope without exactly one replaced owner constructor' }
$start = $starts[0]
$body = $owner.Extent.Text
$offset = $start.Extent.StartOffset - $owner.Extent.StartOffset
$body = $body.Remove($offset, $start.Extent.Text.Length).Insert($offset, '$fakeJob')
$tail = @($ast.EndBlock.Statements | Where-Object { $_.Extent.StartOffset -gt $owner.Extent.EndOffset })
# Omit only the final exit statement: inspect the real emitted report instead.
if ($tail[-1] -isnot [System.Management.Automation.Language.IfStatementAst] -or
    -not $tail[-1].Find({ param($n) $n -is [System.Management.Automation.Language.ExitStatementAst] }, $true)) { throw 'Expected terminal exit gate' }
$reportBody = ($tail[0..($tail.Count-2)] | ForEach-Object { $_.Extent.Text }) -join [Environment]::NewLine
$commands = @($owner.FindAll({ param($n) $n -is [System.Management.Automation.Language.CommandAst] }, $true) |
    ForEach-Object { $_.GetCommandName() })
$methods = @($owner.FindAll({ param($n) $n -is [System.Management.Automation.Language.InvokeMemberExpressionAst] }, $true) |
    ForEach-Object { [pscustomobject]@{ receiver = $_.Expression.Extent.Text; method = $_.Member.Value } })

function Run-Owner($mode) {
    $BackendLabels = $false; $markerRuntime = $null
    $state = [pscustomobject]@{ events = [Collections.Generic.List[string]]::new(); waits = 0; polls = 0; resumed = $false; terminated = $false }
    $output = Join-Path ([IO.Path]::GetTempPath()) ('air-guard-test-' + [guid]::NewGuid())
    $null = [IO.Directory]::CreateDirectory($output)
    $trace = Join-Path $output 'trace'
    $timer = [pscustomobject]@{ Elapsed = [pscustomobject]@{ TotalSeconds = 0 } }
    $fakeProcess = [pscustomobject]@{ Id = 42; ExitCode = 0 }
    $fakeProcess | Add-Member ScriptMethod WaitForExit {
        param($milliseconds)
        $state.waits++
        if ($mode -eq 'cleanup-errors' -and $milliseconds -eq 5000) { throw 'simulated wait failure' }
        if ($mode -in @('wall', 'fast-exit', 'cleanup-errors')) { $timer.Elapsed.TotalSeconds = 121 }
        if ($mode -eq 'fast-exit' -or $state.terminated -or $state.waits -gt 1) { return $true }
        return $false
    }.GetNewClosure()
    $fakeProcess | Add-Member ScriptMethod Terminate {
        $state.events.Add('terminate:42')
        if ($mode -eq 'cleanup-errors') { throw 'simulated terminate failure' }
        $state.terminated = $true
    }.GetNewClosure()
    $fakeProcess | Add-Member ScriptMethod Resume {
        $state.events.Add('resume:42')
        if ($mode -eq 'resume-error') { throw 'simulated resume failure' }
        $state.resumed = $true
    }.GetNewClosure()
    $fakeProcess | Add-Member ScriptMethod Dispose {
        $state.events.Add('process-dispose')
        if ($mode -eq 'cleanup-errors') { throw 'simulated process close failure' }
    }.GetNewClosure()
    $fakeJob = [pscustomobject]@{ CleanupErrors = @() }
    $fakeJob | Add-Member ScriptMethod StartSuspended {
        $state.events.Add('create-atomic-suspended')
        if ($mode -eq 'start-error') { throw 'simulated atomic create failure' }
        return $fakeProcess
    }.GetNewClosure()
    $fakeJob | Add-Member ScriptMethod Dispose {
        $state.events.Add('job-dispose')
        if ($mode -eq 'cleanup-errors') { throw 'simulated job close failure' }
    }.GetNewClosure()
    function Get-AirAvailablePhysicalMemory {
        $state.polls++
        if ($mode -eq 'memory' -or ($mode -eq 'memory-live' -and $state.resumed) -or ($mode -eq 'memory-final' -and $state.terminated)) { return (4GB - 1) }; return 4GB
    }
    function Get-ChildItem {
        param($LiteralPath, [switch]$File, [switch]$Recurse)
        if ($LiteralPath -eq $trace) {
            if ($mode -eq 'inventory-error') { throw 'simulated inventory failure' }
            return
        }
        [pscustomobject]@{ Length = $(if ($mode -eq 'files' -or ($mode -eq 'files-live' -and $state.resumed) -or ($mode -eq 'files-final' -and $state.terminated)) { 256MB + 1 } else { 256MB }) }
    }
    function Set-Content {
        param($LiteralPath, $Encoding, [Parameter(ValueFromPipeline)]$Value)
        process {
            if ($mode -eq 'report-error') { throw 'simulated report write failure' }
            [IO.File]::WriteAllText($LiteralPath, $Value)
        }
    }
    $job = $null; $process = $null; $failure = $null; $exitCode = $null; $escaped = $null
    $cleanupErrors = [Collections.Generic.List[string]]::new()
    $ngfx = 'mock-only'
    try { Invoke-Expression $body | Out-Null; Invoke-Expression $reportBody | Out-Null } catch { $escaped = $_.Exception.Message }
    $result = [pscustomobject]@{ mode = $mode; failure = $failure; escaped = $escaped;
        events = @($state.events); polls = $state.polls; exitCode = $exitCode; cleanupErrors = @($cleanupErrors);
        report = $report; reportSaved = [IO.File]::Exists((Join-Path $output 'guard.json')) }
    # Remove only this probe's fresh temp files; no real profiler artifacts.
    [IO.Directory]::Delete($output, $true)
    return $result
}
$cases = @('normal', 'wall', 'memory', 'files', 'memory-live', 'files-live', 'memory-final', 'files-final', 'start-error', 'resume-error', 'fast-exit', 'cleanup-errors', 'inventory-error', 'report-error') |
    ForEach-Object { Run-Owner $_ }

# Safe native ownership test: a suspended CPU child cannot execute; its sleeping
# descendant must inherit the same Job and die when that Job is closed.
$safeDirectory = Join-Path ([IO.Path]::GetTempPath()) ('air-job-test-' + [guid]::NewGuid())
$null = [IO.Directory]::CreateDirectory($safeDirectory)
$native = [ordered]@{}
$realJob = $null; $realChild = $null; $descendant = $null
try {
    $pwsh = (Get-Process -Id $PID).Path
    $sleeper = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes('Start-Sleep -Seconds 30'))
    $payload = '$p=Start-Process -FilePath ''' + $pwsh.Replace("'", "''") + ''' -WindowStyle Hidden -ArgumentList @(''-NoProfile'',''-NonInteractive'',''-EncodedCommand'',''' + $sleeper + ''') -PassThru; [Console]::Out.WriteLine($p.Id); [Console]::Error.WriteLine(''owned stderr''); Start-Sleep -Seconds 30'
    $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($payload))
    $out = Join-Path $safeDirectory 'stdout.log'; $err = Join-Path $safeDirectory 'stderr.log'
    $realJob = [AirOwnedProfilerJob]::new()
    $realChild = $realJob.StartSuspended($pwsh, [string[]]@('-NoProfile','-NonInteractive','-EncodedCommand',$encoded), $safeDirectory, $out, $err)
    $native.memberBeforeResume = [AirGuardLayoutProbe]::Contains($realJob, $realChild.Id)
    Start-Sleep -Milliseconds 100
    $native.suspendedBytes = (Get-Item -LiteralPath $out).Length
    $realChild.Resume()
    $deadline = [Diagnostics.Stopwatch]::StartNew()
    while ((Get-Item -LiteralPath $out).Length -eq 0 -and $deadline.Elapsed.TotalSeconds -lt 10) { Start-Sleep -Milliseconds 50 }
    $reader = [IO.StreamReader]::new([IO.FileStream]::new($out, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::ReadWrite))
    try { $descendantId = [int]$reader.ReadLine() } finally { $reader.Dispose() }
    $descendant = [Diagnostics.Process]::GetProcessById($descendantId)
    $native.descendantMember = [AirGuardLayoutProbe]::Contains($realJob, $descendantId)
    $realJob.Dispose(); $realJob = $null
    $native.parentExited = $realChild.WaitForExit(5000)
    $native.descendantExited = $descendant.WaitForExit(5000)
    $native.stderr = [IO.File]::ReadAllText($err).Trim()
    $native.ordinaryAccepted = $false
} finally {
    if ($realJob) { $realJob.Dispose() }
    if ($realChild) { $realChild.Terminate(); $null = $realChild.WaitForExit(5000); $realChild.Dispose() }
    if ($descendant) { $descendant.Dispose() }
    [IO.Directory]::Delete($safeDirectory, $true)
}
[pscustomobject]@{ flags = $flags; labelledFlags = $labelledFlags; standalonePlan = $standalonePlan; modeCases = @($modeCases); layout = $layout; jobConfiguration = [AirGuardLayoutProbe]::Configuration(); cases = @($cases);
    commands = $commands; methods = $methods; reportKeys = $reportKeys; native = $native } | ConvertTo-Json -Depth 8 -Compress
`;

let evidence;
function inspect() {
  if (evidence) return evidence;
  const result = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', probe], {
    encoding: 'utf8', windowsHide: true, timeout: 30000,
    env: { ...process.env, AIR_GUARD_PATH: fileURLToPath(new URL('../native/tools/profile-dawn-sky.ps1', import.meta.url)) },
  });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  const line = result.stdout.split(/\r?\n/).findLast(value => value.startsWith('{'));
  assert.ok(line, result.stdout + result.stderr);
  evidence = JSON.parse(line);
  return evidence;
}
const options = { skip: process.platform !== 'win32' };

const markerProbe = String.raw`
$ErrorActionPreference = 'Stop'
$tokens = $null; $errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($env:AIR_GUARD_PATH, [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw ($errors | Out-String) }
$functions = @($ast.FindAll({ param($n)
    $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Test-AirDawnMarkerRuntime'
}, $true))
if ($functions.Count -ne 1) { throw 'Expected marker preflight' }
Invoke-Expression $functions[0].Extent.Text
$checks = @($ast.EndBlock.Statements | Where-Object {
    $_ -is [System.Management.Automation.Language.AssignmentStatementAst] -and
    $_.Left.Extent.Text -in @('$resolvedDawnModule', '$markerRuntime')
})
if ($checks.Count -ne 2) { throw 'Expected resolved module and marker preflight assignments' }
$preflight = ($checks | ForEach-Object { $_.Extent.Text }) -join [Environment]::NewLine
$reportAssignment = @($ast.EndBlock.Statements | Where-Object {
    $_ -is [System.Management.Automation.Language.AssignmentStatementAst] -and $_.Left.Extent.Text -eq '$report'
})
if ($reportAssignment.Count -ne 1) { throw 'Expected guard report assignment' }
$firstOutput = @($ast.FindAll({ param($n)
    $n -is [System.Management.Automation.Language.CommandAst] -and $n.GetCommandName() -eq 'New-Item'
}, $true) | Sort-Object { $_.Extent.StartOffset })[0]
$launch = @($ast.FindAll({ param($n)
    $n -is [System.Management.Automation.Language.InvokeMemberExpressionAst] -and $n.Member.Value -eq 'StartSuspended'
}, $true))
if ($launch.Count -ne 1) { throw 'Expected single owned launch' }
$orderSafe = $checks[-1].Extent.EndOffset -lt $firstOutput.Extent.StartOffset -and
    $firstOutput.Extent.StartOffset -lt $launch[0].Extent.StartOffset

function Run-MarkerCase($mode, $labels, $standalone) {
    $state = [pscustomobject]@{ calls = [Collections.Generic.List[string]]::new(); outputCreated = $false; launched = $false }
    $DawnModule = 'C:/caller alias/index.js'; $BackendLabels = $labels; $Standalone = $standalone
    $markerRuntime = $null; $failure = $null; $report = $null
    function Resolve-Path {
        param($LiteralPath)
        $state.calls.Add('resolve:' + $LiteralPath)
        [pscustomobject]@{ ProviderPath = 'C:\resolved webgpu\index.js' }
    }
    function Get-Item {
        param($LiteralPath)
        if ($LiteralPath -ne 'C:\resolved webgpu\index.js') { throw 'Must inspect resolved index, not caller alias' }
        $state.calls.Add('index:' + $LiteralPath)
        [pscustomobject]@{ FullName = $LiteralPath; DirectoryName = 'C:\resolved webgpu';
            Name = $(if ($mode -eq 'invalid-index') { 'proxy.js' } else { 'index.js' }); PSIsContainer = $mode -eq 'directory-index' }
    }
    function Test-Path {
        param($LiteralPath, $PathType)
        if ($PathType -ne 'Leaf') { throw 'Files, not directories, required' }
        $state.calls.Add('exists:' + $LiteralPath)
        if ($mode -eq 'missing-addon' -and $LiteralPath.EndsWith('dawn.node')) { return $false }
        if ($mode -eq 'missing-runtime' -and $LiteralPath.EndsWith('WinPixEventRuntime.dll')) { return $false }
        return $true
    }
    function Get-FileHash {
        param($LiteralPath, $Algorithm)
        $state.calls.Add('hash:' + $LiteralPath)
        if ($Algorithm -cne 'SHA256') { throw 'Must use SHA256' }
        if ($mode -eq 'hash-error') { throw 'simulated hash failure' }
        [pscustomobject]@{ Hash = $(if ($mode -eq 'wrong-hash') { '0' * 64 } else {
            '81adcfd8253c3489be720da7e30f16004dc9a1f02a8b418c6c3aef4993032e6d' }) }
    }
    function Get-AuthenticodeSignature {
        param($LiteralPath)
        $state.calls.Add('signature:' + $LiteralPath)
        if ($mode -eq 'signature-error') { throw 'simulated signature failure' }
        $certificate = [pscustomobject]@{}
        $certificate | Add-Member ScriptMethod GetNameInfo {
            param($type, $issuer)
            if ($type -ne [Security.Cryptography.X509Certificates.X509NameType]::SimpleName -or $issuer) { throw 'Wrong signer identity query' }
            if ($mode -eq 'wrong-signer') { return 'Other Microsoft Corporation Tools' }
            return 'Microsoft Corporation'
        }.GetNewClosure()
        [pscustomobject]@{ Status = $(if ($mode -eq 'invalid-signature') { 'NotSigned' } else { 'Valid' });
            SignerCertificate = $(if ($mode -eq 'missing-certificate') { $null } else { $certificate }) }
    }
    try {
        Invoke-Expression $preflight
        $state.outputCreated = $true
        $state.launched = $true
        $timer = [pscustomobject]@{ Elapsed = [pscustomobject]@{ TotalSeconds = 0 } }
        $exitCode = 0; $files = @(); $cleanupErrors = [Collections.Generic.List[string]]::new()
        Invoke-Expression $reportAssignment[0].Extent.Text
    } catch { $failure = $_.Exception.Message }
    [pscustomobject]@{ mode = $mode; labels = $labels; standalone = $standalone; failure = $failure;
        outputCreated = $state.outputCreated; launched = $state.launched;
        calls = @($state.calls); markerRuntime = $markerRuntime; report = $report }
}
$cases = foreach ($standalone in @($false, $true)) {
    foreach ($mode in @('valid', 'invalid-index', 'directory-index', 'missing-addon', 'missing-runtime', 'wrong-hash',
        'hash-error', 'invalid-signature', 'missing-certificate', 'wrong-signer', 'signature-error')) {
        Run-MarkerCase $mode $true $standalone
    }
    Run-MarkerCase 'missing-runtime' $false $standalone
}
[pscustomobject]@{ orderSafe = $orderSafe; cases = @($cases) } | ConvertTo-Json -Depth 7 -Compress
`;

let markerEvidence;
function inspectMarkers() {
  if (markerEvidence) return markerEvidence;
  const result = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', markerProbe], {
    encoding: 'utf8', windowsHide: true, timeout: 15000,
    env: { ...process.env, AIR_GUARD_PATH: fileURLToPath(new URL('../native/tools/profile-dawn-sky.ps1', import.meta.url)) },
  });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  markerEvidence = JSON.parse(result.stdout.trim());
  return markerEvidence;
}

test('label preflight rejects missing, corrupt or untrusted adjacent PIX before output or launch', options, () => {
  assert.equal(inspectMarkers().orderSafe, true);
  for (const result of inspectMarkers().cases.filter(value => value.labels && value.mode !== 'valid')) {
    assert.ok(result.failure, result.mode);
    assert.equal(result.outputCreated, false, result.mode);
    assert.equal(result.launched, false, result.mode);
    assert.equal(result.markerRuntime, null, result.mode);
    if (['missing-addon', 'missing-runtime', 'wrong-hash', 'hash-error'].includes(result.mode)) {
      assert.ok(!result.calls.some(call => call.startsWith('signature:')), 'reject early before signature lookup');
    }
  }
});

test('valid label preflight accepts only the pinned Microsoft DLL next to the resolved addon', options, () => {
  for (const result of inspectMarkers().cases.filter(value => value.labels && value.mode === 'valid')) {
    assert.equal(result.failure, null);
    assert.equal(result.launched, true);
    const runtime = result.markerRuntime;
    const expectedPath = 'C:/resolved webgpu/dist/win32-x64/WinPixEventRuntime.dll';
    assert.equal(runtime.dawnModulePath.replaceAll('\\', '/'), 'C:/resolved webgpu/index.js');
    assert.equal(runtime.addonPath.replaceAll('\\', '/'), 'C:/resolved webgpu/dist/win32-x64/dawn.node');
    assert.equal(runtime.path.replaceAll('\\', '/'), expectedPath);
    assert.equal(runtime.sha256, '81ADCFD8253C3489BE720DA7E30F16004DC9A1F02A8B418C6C3AEF4993032E6D');
    assert.equal(runtime.signatureStatus, 'Valid');
    assert.equal(runtime.signer, 'Microsoft Corporation');
    assert.equal(runtime.validated, true);
    assert.equal(runtime.runtimeLoadingVerified, false);
    assert.equal(result.report.backendLabels, true);
    assert.deepEqual(result.report.markerRuntime, runtime);
    assert.equal(result.report.runMode, result.standalone ? 'standalone-dawn-qa' : 'nsight-capture');
    for (const key of ['sourceAccepted', 'ordinarySceneAccepted', 'performanceAccepted']) assert.equal(result.report[key], false);
    const checked = result.calls.filter(call => call.startsWith('hash:') || call.startsWith('signature:'));
    assert.deepEqual(checked.map(call => call.replaceAll('\\', '/')), ['hash:' + expectedPath, 'signature:' + expectedPath]);
  }
});

test('without backend labels both profiler and standalone skip marker requirements', options, () => {
  for (const result of inspectMarkers().cases.filter(value => !value.labels)) {
    assert.equal(result.failure, null);
    assert.equal(result.launched, true);
    assert.equal(result.markerRuntime, null);
    assert.equal(result.report.backendLabels, false);
    assert.equal(result.report.markerRuntime, null);
    assert.deepEqual(result.calls, ['resolve:C:/caller alias/index.js']);
  }
});

test('profiler arguments evaluate to bounded capture and unmodified host policy', options, () => {
  const { flags, labelledFlags, standalonePlan } = inspect();
  assert.deepEqual(standalonePlan, { executable: 'C:/mock node.exe', arguments: [
    'C:/mock target.mjs', 'C:/input with spaces', '--backend-labels', '--first-fused',
  ] }, 'standalone must launch only the selected QA script, not the profiler');
  const labelledExpected = [...flags];
  labelledExpected[labelledExpected.indexOf('--args') + 1] += ' "--backend-labels"';
  assert.deepEqual(labelledFlags, labelledExpected, 'label switch must affect only target arguments');
  const expected = new Map([
    ['--activity', 'GPU Trace Profiler'], ['--start-after-submits', '1'],
    ['--limit-to-submits', '12'], ['--max-duration-ms', '100'], ['--trace-timeout', '60'],
    ['--architecture', 'Ampere GA10x'], ['--metric-set-name', 'Top-Level Triage'],
    ['--pc-samples-per-pm-interval-per-sm', '4096'], ['--set-gpu-clocks', 'unaltered'],
    ['--collect-screenshot', '0'], ['--disable-d3d12-debug-layer', '0'],
    ['--exe', 'C:/mock node.exe'], ['--dir', 'C:/mock repo'], ['--output-dir', 'C:/mock trace'],
    ['--args', '"C:/mock target.mjs" "C:/input with spaces"'],
  ]);
  const switches = new Set(['--no-timeout', '--real-time-shader-profiler', '--auto-export']);
  for (let i = 0; i < flags.length; i++) {
    const flag = flags[i];
    if (switches.delete(flag)) continue;
    assert.ok(expected.has(flag), `unexpected/duplicate profiler flag: ${flag}`);
    assert.equal(flags[++i], expected.get(flag), flag);
    expected.delete(flag);
  }
  assert.equal(expected.size + switches.size, 0, 'missing profiler policy');
});

test('relief diagnostics require one standalone transport and exact query input, without launching anything', options, () => {
  assert.deepEqual(inspect().modeCases, [
    { name: 'normal', rejected: false }, { name: 'texture', rejected: false },
    { name: 'frame', rejected: false }, { name: 'context', rejected: false },
    { name: 'counters', rejected: false }, { name: 'counters-context', rejected: true },
    { name: 'counters-profiler', rejected: true },
    { name: 'observer', rejected: false }, { name: 'observer-context', rejected: true },
    { name: 'observer-profiler', rejected: true },
    { name: 'stepobserver', rejected: false },
    { name: 'stepobserver-context', rejected: true },
    { name: 'stepobserver-profiler', rejected: true },
    { name: 'coregrid', rejected: false },
    { name: 'coregrid-context', rejected: true },
    { name: 'coregrid-profiler', rejected: true },
    { name: 'coregrid-stepobserver', rejected: true },
    { name: 'worlddomain', rejected: false },
    { name: 'worlddomain-context', rejected: true },
    { name: 'worlddomain-profiler', rejected: true },
    { name: 'worlddomain-coregrid', rejected: true },
    { name: 'context-plus-frame', rejected: true }, { name: 'context-profiler', rejected: true },
    { name: 'two-transports', rejected: true },
    { name: 'profiler', rejected: true }, { name: 'labels', rejected: true },
    { name: 'fused', rejected: true }, { name: 'missing-queries', rejected: true },
    { name: 'orphan-queries', rejected: true },
  ]);
});

test('C# interop declarations match Windows x64 extended Job limit layout', options, () => {
  assert.deepEqual(inspect().layout, { pointer: 8, basic: 64, limits: 144, jobMemory: 120 });
});

test('real unattached Job has aggregate 6GiB memory and kill-on-close, without breakaway', options, () => {
  assert.deepEqual(inspect().jobConfiguration, [0x2000 | 0x200, 6 * 1024 ** 3]);
});

test('executed owner scope enforces wall/free-memory/output boundaries and closes owned job first', options, () => {
  const { cases } = inspect();
  for (const [mode, message] of [['wall', 'Profiler wall cap.'], ['memory-live', 'Profiler free-memory cap.'], ['files-live', 'Profiler output cap.']]) {
    const result = cases.find(value => value.mode === mode);
    assert.equal(result.failure, message);
    assert.equal(result.escaped, null);
    assert.deepEqual(result.events, ['create-atomic-suspended', 'resume:42', 'job-dispose', 'terminate:42', 'process-dispose']);
  }
  const normal = cases.find(value => value.mode === 'normal');
  assert.equal(normal.failure, null, 'exact 4GiB/256MiB boundary should be admitted');
  assert.equal(normal.exitCode, 0);
  assert.deepEqual(normal.events, ['create-atomic-suspended', 'resume:42', 'job-dispose', 'terminate:42', 'process-dispose']);
});

test('preflight rejection never creates a process and atomic-create/resume failures close ownership', options, () => {
  const { cases } = inspect();
  for (const mode of ['memory', 'files']) {
    const result = cases.find(value => value.mode === mode);
    assert.ok(result.failure);
    assert.deepEqual(result.events, []);
  }
  const start = cases.find(value => value.mode === 'start-error');
  assert.match(start.failure, /simulated atomic create failure/);
  assert.deepEqual(start.events, ['create-atomic-suspended', 'job-dispose']);
  const resume = cases.find(value => value.mode === 'resume-error');
  assert.match(resume.failure, /simulated resume failure/);
  assert.deepEqual(resume.events, ['create-atomic-suspended', 'resume:42', 'job-dispose', 'terminate:42', 'process-dispose']);
});

test('cleanup terminates only the owned handle; no name/global process termination or output buffering', options, () => {
  const { cases, commands, methods, reportKeys } = inspect();
  assert.ok(cases.length);
  assert.deepEqual(methods.filter(value => value.method === 'Terminate'), [{ receiver: '$process', method: 'Terminate' }]);
  assert.ok(!methods.some(value => ['Kill', 'ReadToEndAsync', 'ReadToEnd'].includes(value.method)));
  for (const command of commands) assert.ok(['Write-Output', 'Assert-AirProfilerCaps', 'Join-Path'].includes(command), command);
  for (const key of ['sourceAccepted', 'ordinarySceneAccepted', 'performanceAccepted', 'cleanupErrors', 'backendLabels', 'markerRuntime']) assert.ok(reportKeys.includes(key));
  assert.equal(cases.find(value => value.mode === 'normal').report.backendLabels, false);
  assert.equal(cases.find(value => value.mode === 'normal').report.markerRuntime, null);
});

test('guard must reject an over-wall run even if profiler exits before first polling tick', options, () => {
  const result = inspect().cases.find(value => value.mode === 'fast-exit');
  assert.equal(result.failure, 'Profiler wall cap.');
});

test('cleanup independently retains job, terminate, wait, close and final-cap errors', options, () => {
  const result = inspect().cases.find(value => value.mode === 'cleanup-errors');
  assert.equal(result.escaped, null);
  assert.equal(result.failure, 'Profiler wall cap.');
  assert.ok(result.events.includes('process-dispose'));
  assert.equal(result.cleanupErrors.length, 5);
  for (const prefix of ['Job close:', 'Owned process terminate:', 'Owned process wait:', 'Owned process close:', 'Final caps:']) {
    assert.ok(result.cleanupErrors.some(message => message.startsWith(prefix)), prefix);
  }
  assert.equal(result.reportSaved, true);
  assert.deepEqual(result.report.cleanupErrors, result.cleanupErrors);
});

test('final caps, inventory and report-write errors retain explicit nonacceptance evidence', options, () => {
  for (const mode of ['memory-final', 'files-final', 'inventory-error', 'report-error']) {
    const result = inspect().cases.find(value => value.mode === mode);
    assert.equal(result.escaped, null);
    assert.equal(result.cleanupErrors.length, 1, mode);
    assert.equal(result.reportSaved, mode !== 'report-error');
    assert.deepEqual(result.report.cleanupErrors, result.cleanupErrors);
    for (const key of ['sourceAccepted', 'ordinarySceneAccepted', 'performanceAccepted']) assert.equal(result.report[key], false);
  }
});

test('real suspended CPU child is already owned, redirects to disk and cannot leave a descendant', options, () => {
  assert.deepEqual(inspect().native, {
    memberBeforeResume: true, suspendedBytes: 0, descendantMember: true,
    parentExited: true, descendantExited: true, stderr: 'owned stderr', ordinaryAccepted: false,
  });
});

test('coordinate observer flag is routed only under the existing standalone observer guard', options, () => {
  const script = String.raw`
$ErrorActionPreference = 'Stop'; $tokens = $null; $errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($env:AIR_GUARD_PATH, [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw ($errors | Out-String) }
$guard = @($ast.FindAll({param($n) $n -is [System.Management.Automation.Language.IfStatementAst] -and
    $n.Extent.Text.Contains("throw 'ObserverCoordinates requires") }, $true))
$route = @($ast.FindAll({param($n) $n -is [System.Management.Automation.Language.IfStatementAst] -and
    $n.Clauses[0].Item1.Extent.Text -eq '$ObserverCoordinates' }, $true))
if ($guard.Count -ne 1 -or $route.Count -ne 1) { throw 'Expected exact coordinate guard/route' }
$rows = @()
foreach ($enabled in @($false,$true)) { foreach ($standalone in @($false,$true)) { foreach ($observer in @($false,$true)) {
    $ObserverCoordinates = $enabled; $Standalone = $standalone; $ReliefSegmentObserver = $observer
    $targetArgs = @('original'); $rejected = $false
    try { Invoke-Expression $guard[0].Extent.Text } catch { $rejected = $true }
    if (-not $rejected) { Invoke-Expression $route[0].Extent.Text }
    $rows += [pscustomobject]@{ enabled=$enabled; standalone=$standalone; observer=$observer; rejected=$rejected; args=@($targetArgs) }
}}}
$rows | ConvertTo-Json -Compress -Depth 4
`;
  const run = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', script], {
    env: { ...process.env, AIR_GUARD_PATH: fileURLToPath(new URL('../native/tools/profile-dawn-sky.ps1', import.meta.url)) },
    encoding: 'utf8', windowsHide: true, timeout: 15000,
  });
  assert.equal(run.status, 0, run.stderr);
  const rows = JSON.parse(run.stdout); assert.equal(rows.length, 8);
  for (const row of rows) {
    assert.equal(row.rejected, row.enabled && !(row.standalone && row.observer));
    assert.deepEqual(row.args, !row.rejected && row.enabled ? ['original', '--coordinates'] : ['original']);
  }
});

test('point-sample observer mode requires coordinates and retains ordered explicit CLI flags', options, () => {
  const script = String.raw`
$ErrorActionPreference = 'Stop'; $tokens = $null; $errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($env:AIR_GUARD_PATH, [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw ($errors | Out-String) }
$guards = @($ast.EndBlock.Statements | Where-Object { $_ -is [System.Management.Automation.Language.IfStatementAst] -and
    ($_.Extent.Text.Contains("throw 'ObserverSamples requires") -or $_.Extent.Text.Contains("throw 'ObserverCoordinates requires")) })
$routes = @($ast.FindAll({param($n) $n -is [System.Management.Automation.Language.IfStatementAst] -and
    ($n.Clauses[0].Item1.Extent.Text -eq '$ObserverSamples' -or $n.Clauses[0].Item1.Extent.Text -eq '$ObserverCoordinates') }, $true))
if ($guards.Count -ne 2 -or $routes.Count -ne 2) { throw 'Expected two observer guards/routes' }
$rows = @()
foreach ($samples in @($false,$true)) { foreach ($coords in @($false,$true)) {
foreach ($standalone in @($false,$true)) { foreach ($observer in @($false,$true)) {
    $ObserverSamples=$samples; $ObserverCoordinates=$coords; $Standalone=$standalone; $ReliefSegmentObserver=$observer
    $targetArgs=@('original'); $rejected=$false
    try { foreach ($guard in $guards) { Invoke-Expression $guard.Extent.Text } } catch { $rejected=$true }
    if (-not $rejected) { foreach ($route in $routes) { Invoke-Expression $route.Extent.Text } }
    $rows += [pscustomobject]@{samples=$samples; coords=$coords; standalone=$standalone; observer=$observer; rejected=$rejected; args=@($targetArgs)}
}}}}
$rows | ConvertTo-Json -Compress -Depth 4
`;
  const run = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', script], {
    env: { ...process.env, AIR_GUARD_PATH: fileURLToPath(new URL('../native/tools/profile-dawn-sky.ps1', import.meta.url)) },
    encoding: 'utf8', windowsHide: true, timeout: 15000,
  });
  assert.equal(run.status, 0, run.stderr);
  const rows = JSON.parse(run.stdout); assert.equal(rows.length, 16);
  for (const row of rows) {
    assert.equal(row.rejected, row.samples && !row.coords || row.coords && !(row.standalone && row.observer));
    assert.deepEqual(row.args, row.rejected ? ['original'] : ['original',
      ...(row.coords ? ['--coordinates'] : []), ...(row.samples ? ['--samples'] : [])]);
  }
});

test('geography mode requires the full standalone observer chain and ordered arguments', options, () => {
  const script = String.raw`
$ErrorActionPreference='Stop'; $tokens=$null; $errors=$null
$ast=[System.Management.Automation.Language.Parser]::ParseFile($env:AIR_GUARD_PATH,[ref]$tokens,[ref]$errors)
if ($errors.Count) { throw ($errors | Out-String) }
$guards=@($ast.EndBlock.Statements | Where-Object { $_ -is [System.Management.Automation.Language.IfStatementAst] -and
  $_.Extent.Text -match "throw 'Observer(Geography|Samples|Coordinates) requires" })
$routes=@($ast.FindAll({param($n) $n -is [System.Management.Automation.Language.IfStatementAst] -and
  $n.Clauses[0].Item1.Extent.Text -match '^\$Observer(Geography|Samples|Coordinates)$' },$true))
if ($guards.Count -ne 3 -or $routes.Count -ne 3) { throw 'Expected three guards/routes' }
$rows=@()
for ($bits=0; $bits -lt 32; $bits++) {
  $ObserverGeography=[bool]($bits -band 1); $ObserverSamples=[bool]($bits -band 2); $ObserverCoordinates=[bool]($bits -band 4)
  $Standalone=[bool]($bits -band 8); $ReliefSegmentObserver=[bool]($bits -band 16)
  $targetArgs=@('original'); $rejected=$false
  try { foreach($g in $guards) { Invoke-Expression $g.Extent.Text } } catch { $rejected=$true }
  if (-not $rejected) { foreach($r in $routes) { Invoke-Expression $r.Extent.Text } }
  $rows += [pscustomobject]@{ bits=$bits; rejected=$rejected; args=@($targetArgs) }
}
$rows | ConvertTo-Json -Compress -Depth 4
`;
  const run = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', script], {
    env: { ...process.env, AIR_GUARD_PATH: fileURLToPath(new URL('../native/tools/profile-dawn-sky.ps1', import.meta.url)) },
    encoding: 'utf8', windowsHide: true, timeout: 15000,
  });
  assert.equal(run.status, 0, run.stderr); const rows = JSON.parse(run.stdout); assert.equal(rows.length, 32);
  for (const row of rows) {
    const [geography, samples, coords, standalone, observer] = [1, 2, 4, 8, 16].map(mask => Boolean(row.bits & mask));
    assert.equal(row.rejected, geography && !samples || samples && !coords || coords && !(standalone && observer));
    assert.deepEqual(row.args, row.rejected ? ['original'] : ['original', ...(coords ? ['--coordinates'] : []),
      ...(samples ? ['--samples'] : []), ...(geography ? ['--geography'] : [])]);
  }
});

test('WorldRadial exhaustively requires standalone world-domain mode and routes only --radial', options, () => {
  const script = String.raw`
$ErrorActionPreference='Stop'; $tokens=$null; $errors=$null
$ast=[System.Management.Automation.Language.Parser]::ParseFile($env:AIR_GUARD_PATH,[ref]$tokens,[ref]$errors)
if ($errors.Count) { throw ($errors | Out-String) }
$parameter=@($ast.ParamBlock.Parameters | Where-Object { $_.Name.VariablePath.UserPath -eq 'WorldRadial' })
if ($parameter.Count -ne 1 -or $parameter[0].StaticType -ne [System.Management.Automation.SwitchParameter]) { throw 'Expected WorldRadial switch parameter' }
$guard=@($ast.EndBlock.Statements | Where-Object { $_ -is [System.Management.Automation.Language.IfStatementAst] -and
  $_.Extent.Text.Contains("throw 'WorldRadial requires") })
$route=@($ast.FindAll({param($n) $n -is [System.Management.Automation.Language.IfStatementAst] -and
  $n.Clauses[0].Item1.Extent.Text -eq '$WorldRadial' },$true))
$target=@($ast.FindAll({param($n) $n -is [System.Management.Automation.Language.AssignmentStatementAst] -and
  $n.Left.Extent.Text -eq '$targetScript' },$true))
if ($guard.Count -ne 1 -or $route.Count -ne 1 -or $target.Count -ne 1) { throw 'Expected unique radial guard, route and target selection' }
$ReliefTexture=$false; $ReliefFrame=$false; $ReliefRootContext=$false; $ReliefQueryCounters=$false
$ReliefSegmentObserver=$false; $ReliefStepObserver=$false; $ReliefCoreGrid=$false
$rows=@()
for ($bits=0; $bits -lt 8; $bits++) {
  $WorldRadial=[bool]($bits -band 1); $Standalone=[bool]($bits -band 2); $ReliefWorldDomain=[bool]($bits -band 4)
  $reliefQa=$ReliefWorldDomain
  $targetArgs=@('fixture','original','ray-dump','dawn-index','output','queries'); $rejected=$false
  try { Invoke-Expression $guard[0].Extent.Text } catch { $rejected=$true }
  Invoke-Expression $target[0].Extent.Text
  if (-not $rejected) { Invoke-Expression $route[0].Extent.Text }
  $rows += [pscustomobject]@{ bits=$bits; rejected=$rejected; target=$targetScript; args=@($targetArgs) }
}
$rows | ConvertTo-Json -Compress -Depth 4
`;
  const run = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', script], {
    env: { ...process.env, AIR_GUARD_PATH: fileURLToPath(new URL('../native/tools/profile-dawn-sky.ps1', import.meta.url)) },
    encoding: 'utf8', windowsHide: true, timeout: 15000,
  });
  assert.equal(run.status, 0, run.stderr || run.error?.message);
  const rows = JSON.parse(run.stdout); assert.equal(rows.length, 8);
  assert.deepEqual(rows.map(row => row.bits), [0, 1, 2, 3, 4, 5, 6, 7]);
  for (const row of rows) {
    const [enabled, standalone, worldDomain] = [1, 2, 4].map(mask => Boolean(row.bits & mask));
    assert.equal(row.rejected, enabled && !(standalone && worldDomain), `mode bits ${row.bits}`);
    assert.equal(row.target, worldDomain ? 'tools/relief-world-domain-dawn.mjs' : 'tools/sky-query-color-dawn-qa.mjs');
    assert.deepEqual(row.args, ['fixture', 'original', 'ray-dump', 'dawn-index', 'output', 'queries',
      ...(!row.rejected && enabled ? ['--radial'] : [])]);
  }
});

test('CoreRectangle exhaustively requires standalone core-grid mode and routes only --rectangle', options, () => {
  const script = String.raw`
$ErrorActionPreference='Stop'; $tokens=$null; $errors=$null
$ast=[System.Management.Automation.Language.Parser]::ParseFile($env:AIR_GUARD_PATH,[ref]$tokens,[ref]$errors)
if ($errors.Count) { throw ($errors | Out-String) }
$parameter=@($ast.ParamBlock.Parameters | Where-Object { $_.Name.VariablePath.UserPath -eq 'CoreRectangle' })
if ($parameter.Count -ne 1 -or $parameter[0].StaticType -ne [System.Management.Automation.SwitchParameter]) { throw 'Expected CoreRectangle switch parameter' }
$guard=@($ast.EndBlock.Statements | Where-Object { $_ -is [System.Management.Automation.Language.IfStatementAst] -and
  $_.Extent.Text.Contains("throw 'CoreRectangle requires") })
$route=@($ast.FindAll({param($n) $n -is [System.Management.Automation.Language.IfStatementAst] -and
  $n.Clauses[0].Item1.Extent.Text -eq '$CoreRectangle' },$true))
$target=@($ast.FindAll({param($n) $n -is [System.Management.Automation.Language.AssignmentStatementAst] -and
  $n.Left.Extent.Text -eq '$targetScript' },$true))
if ($guard.Count -ne 1 -or $route.Count -ne 1 -or $target.Count -ne 1) { throw 'Expected unique rectangle guard, route and target selection' }
$ReliefTexture=$false; $ReliefFrame=$false; $ReliefRootContext=$false; $ReliefQueryCounters=$false
$ReliefSegmentObserver=$false; $ReliefStepObserver=$false; $ReliefWorldDomain=$false
$rows=@()
for ($bits=0; $bits -lt 8; $bits++) {
  $CoreRectangle=[bool]($bits -band 1); $Standalone=[bool]($bits -band 2); $ReliefCoreGrid=[bool]($bits -band 4)
  $reliefQa=$ReliefCoreGrid
  $targetArgs=@('fixture','original','ray-dump','dawn-index','output','queries'); $rejected=$false
  try { Invoke-Expression $guard[0].Extent.Text } catch { $rejected=$true }
  Invoke-Expression $target[0].Extent.Text
  if (-not $rejected) { Invoke-Expression $route[0].Extent.Text }
  $rows += [pscustomobject]@{ bits=$bits; rejected=$rejected; target=$targetScript; args=@($targetArgs) }
}
$rows | ConvertTo-Json -Compress -Depth 4
`;
  const run = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', script], {
    env: { ...process.env, AIR_GUARD_PATH: fileURLToPath(new URL('../native/tools/profile-dawn-sky.ps1', import.meta.url)) },
    encoding: 'utf8', windowsHide: true, timeout: 15000,
  });
  assert.equal(run.status, 0, run.stderr || run.error?.message);
  const rows = JSON.parse(run.stdout); assert.equal(rows.length, 8);
  assert.deepEqual(rows.map(row => row.bits), [0, 1, 2, 3, 4, 5, 6, 7]);
  for (const row of rows) {
    const [enabled, standalone, coreGrid] = [1, 2, 4].map(mask => Boolean(row.bits & mask));
    assert.equal(row.rejected, enabled && !(standalone && coreGrid), `mode bits ${row.bits}`);
    assert.equal(row.target, coreGrid ? 'tools/relief-core-grid-dawn.mjs' : 'tools/sky-query-color-dawn-qa.mjs');
    assert.deepEqual(row.args, ['fixture', 'original', 'ray-dump', 'dawn-index', 'output', 'queries',
      ...(!row.rejected && enabled ? ['--rectangle'] : [])]);
  }
});

function inspectDomainSkipSwitches(recoveryMatrix, cacheMatrix = false, maskedMatrix = false) {
  const script = String.raw`
$ErrorActionPreference='Stop'; $tokens=$null; $errors=$null
$ast=[System.Management.Automation.Language.Parser]::ParseFile($env:AIR_GUARD_PATH,[ref]$tokens,[ref]$errors)
if ($errors.Count) { throw ($errors | Out-String) }
foreach ($name in @('DomainSkip','DomainRecovery','DomainCache','DomainMasked')) {
  $parameter=@($ast.ParamBlock.Parameters | Where-Object { $_.Name.VariablePath.UserPath -eq $name })
  if ($parameter.Count -ne 1 -or $parameter[0].StaticType -ne [System.Management.Automation.SwitchParameter]) { throw "Expected switch: $name" }
}
$skipGuard=@($ast.EndBlock.Statements | Where-Object { $_ -is [System.Management.Automation.Language.IfStatementAst] -and
  $_.Extent.Text.Contains("throw 'DomainSkip requires") })
$recoveryGuard=@($ast.EndBlock.Statements | Where-Object { $_ -is [System.Management.Automation.Language.IfStatementAst] -and
  $_.Extent.Text.Contains("throw 'DomainRecovery requires") })
$cacheGuard=@($ast.EndBlock.Statements | Where-Object { $_ -is [System.Management.Automation.Language.IfStatementAst] -and
  $_.Extent.Text.Contains("throw 'DomainCache requires") })
$maskedGuard=@($ast.EndBlock.Statements | Where-Object { $_ -is [System.Management.Automation.Language.IfStatementAst] -and
  $_.Extent.Text.Contains("throw 'DomainMasked requires") })
$route=@($ast.FindAll({param($n) $n -is [System.Management.Automation.Language.IfStatementAst] -and
  $n.Clauses[0].Item1.Extent.Text -eq '$DomainSkip' },$true))
$target=@($ast.FindAll({param($n) $n -is [System.Management.Automation.Language.AssignmentStatementAst] -and
  $n.Left.Extent.Text -eq '$targetScript' },$true))
if ($skipGuard.Count -ne 1 -or $recoveryGuard.Count -ne 1 -or $cacheGuard.Count -ne 1 -or $maskedGuard.Count -ne 1 -or $route.Count -ne 1 -or $target.Count -ne 1) { throw 'Expected unique domain guards, route and target selection' }
$ReliefTexture=$false; $ReliefFrame=$false; $ReliefRootContext=$false; $ReliefQueryCounters=$false
$ReliefSegmentObserver=$false; $ReliefCoreGrid=$false; $ReliefWorldDomain=$false
$recoveryMatrix=$env:AIR_DOMAIN_RECOVERY_MATRIX -eq '1'
$cacheMatrix=$env:AIR_DOMAIN_CACHE_MATRIX -eq '1'
$maskedMatrix=$env:AIR_DOMAIN_MASKED_MATRIX -eq '1'
$limit=8; if ($recoveryMatrix) { $limit=16 }
if ($cacheMatrix) { $limit=32 }
if ($maskedMatrix) { $limit=64 }
$rows=@()
for ($bits=0; $bits -lt $limit; $bits++) {
  $DomainSkip=[bool]($bits -band 1); $Standalone=[bool]($bits -band 2); $ReliefStepObserver=[bool]($bits -band 4)
  $DomainRecovery=$recoveryMatrix -and [bool]($bits -band 8)
  $DomainCache=$cacheMatrix -and [bool]($bits -band 16)
  $DomainMasked=$maskedMatrix -and [bool]($bits -band 32)
  $reliefQa=$ReliefStepObserver
  $targetArgs=@('fixture','original','ray-dump','dawn-index','output','queries'); $rejected=$false
  try { Invoke-Expression $maskedGuard[0].Extent.Text; Invoke-Expression $cacheGuard[0].Extent.Text; Invoke-Expression $recoveryGuard[0].Extent.Text; Invoke-Expression $skipGuard[0].Extent.Text } catch { $rejected=$true }
  Invoke-Expression $target[0].Extent.Text
  if (-not $rejected) { Invoke-Expression $route[0].Extent.Text }
  $rows += [pscustomobject]@{ bits=$bits; rejected=$rejected; target=$targetScript; args=@($targetArgs) }
}
$rows | ConvertTo-Json -Compress -Depth 4
`;
  const run = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', script], {
    env: { ...process.env, AIR_DOMAIN_RECOVERY_MATRIX: recoveryMatrix ? '1' : '0', AIR_DOMAIN_CACHE_MATRIX: cacheMatrix ? '1' : '0', AIR_DOMAIN_MASKED_MATRIX: maskedMatrix ? '1' : '0',
      AIR_GUARD_PATH: fileURLToPath(new URL('../native/tools/profile-dawn-sky.ps1', import.meta.url)) },
    encoding: 'utf8', windowsHide: true, timeout: 15000,
  });
  assert.equal(run.status, 0, run.stderr || run.error?.message);
  const rows = JSON.parse(run.stdout), count = maskedMatrix ? 64 : cacheMatrix ? 32 : recoveryMatrix ? 16 : 8;
  assert.equal(rows.length, count);
  assert.deepEqual(rows.map(row => row.bits), Array.from({ length: count }, (_, i) => i));
  return rows;
}

test('DomainSkip eight AST combinations require standalone step-observer and route only --domain-skip', options, () => {
  for (const row of inspectDomainSkipSwitches(false)) {
    const [skip, standalone, observer] = [1, 2, 4].map(mask => Boolean(row.bits & mask));
    assert.equal(row.rejected, skip && !(standalone && observer), `mode bits ${row.bits}`);
    assert.equal(row.target, observer ? 'tools/relief-step-observer-dawn.mjs' : 'tools/sky-query-color-dawn-qa.mjs');
    assert.deepEqual(row.args, ['fixture', 'original', 'ray-dump', 'dawn-index', 'output', 'queries',
      ...(!row.rejected && skip ? ['--domain-skip'] : [])]);
  }
});

test('DomainRecovery sixteen AST combinations require the full chain and exclusively select recovery routing', options, () => {
  for (const row of inspectDomainSkipSwitches(true)) {
    const [skip, standalone, observer, recovery] = [1, 2, 4, 8].map(mask => Boolean(row.bits & mask));
    assert.equal(row.rejected, recovery && !(standalone && observer && skip) || skip && !(standalone && observer), `mode bits ${row.bits}`);
    assert.equal(row.target, observer ? 'tools/relief-step-observer-dawn.mjs' : 'tools/sky-query-color-dawn-qa.mjs');
    assert.deepEqual(row.args, ['fixture', 'original', 'ray-dump', 'dawn-index', 'output', 'queries',
      ...(!row.rejected && skip ? [recovery ? '--domain-recovery' : '--domain-skip'] : [])]);
  }
});

test('DomainCache thirty-two AST combinations require the full standalone recovery chain and route only --domain-cache', options, () => {
  const rows = inspectDomainSkipSwitches(true, true);
  for (const row of rows) {
    const [skip, standalone, observer, recovery, cache] = [1, 2, 4, 8, 16].map(mask => Boolean(row.bits & mask));
    const rejected = cache && !(standalone && observer && skip && recovery)
      || recovery && !(standalone && observer && skip) || skip && !(standalone && observer);
    assert.equal(row.rejected, rejected, `mode bits ${row.bits}`);
    assert.equal(row.target, observer ? 'tools/relief-step-observer-dawn.mjs' : 'tools/sky-query-color-dawn-qa.mjs');
    assert.deepEqual(row.args, ['fixture', 'original', 'ray-dump', 'dawn-index', 'output', 'queries',
      ...(!rejected && skip ? [cache ? '--domain-cache' : recovery ? '--domain-recovery' : '--domain-skip'] : [])]);
  }
  assert.deepEqual(rows.filter(row => (row.bits & 16) && !row.rejected).map(row => row.bits), [31]);
});

test('BodyProfile AST matrix requires standalone queries without competing transports, labels or fused mode', options, () => {
  const script = String.raw`
$ErrorActionPreference='Stop'; $tokens=$null; $errors=$null
$ast=[System.Management.Automation.Language.Parser]::ParseFile($env:AIR_GUARD_PATH,[ref]$tokens,[ref]$errors)
if ($errors.Count) { throw ($errors | Out-String) }
$parameter=@($ast.ParamBlock.Parameters | Where-Object { $_.Name.VariablePath.UserPath -eq 'BodyProfile' })
if ($parameter.Count -ne 1 -or $parameter[0].StaticType -ne [System.Management.Automation.SwitchParameter]) { throw 'Expected BodyProfile switch' }
$profileGuard=@($ast.EndBlock.Statements | Where-Object { $_ -is [System.Management.Automation.Language.IfStatementAst] -and
  $_.Extent.Text.Contains("throw 'BodyProfile requires") })
$transportGuard=@($ast.EndBlock.Statements | Where-Object { $_ -is [System.Management.Automation.Language.IfStatementAst] -and
  $_.Extent.Text.Contains("throw 'Relief transport QA requires") })
$qa=@($ast.FindAll({param($n) $n -is [System.Management.Automation.Language.AssignmentStatementAst] -and $n.Left.Extent.Text -eq '$reliefQa' },$true))
$target=@($ast.FindAll({param($n) $n -is [System.Management.Automation.Language.AssignmentStatementAst] -and $n.Left.Extent.Text -eq '$targetScript' },$true))
$routes=@($ast.EndBlock.Statements | Where-Object { $_ -is [System.Management.Automation.Language.IfStatementAst] -and
  $_.Clauses[0].Item1.Extent.Text -in @('$reliefQa','$ReliefFrame','$ReliefRootContext','$ReliefQueryCounters','$BackendLabels','$FirstFused') })
if ($profileGuard.Count -ne 1 -or $transportGuard.Count -ne 1 -or $qa.Count -ne 1 -or $target.Count -ne 1 -or $routes.Count -ne 6) { throw 'Expected unique profile guards and exact target routing' }
$transportNames=@('ReliefTexture','ReliefFrame','ReliefRootContext','ReliefQueryCounters','ReliefSegmentObserver','ReliefStepObserver','ReliefCoreGrid','ReliefWorldDomain')
$rows=@()
foreach ($transport in @('none')+$transportNames) {
  for ($bits=0; $bits -lt 32; $bits++) {
    foreach ($name in $transportNames) { Set-Variable -Name $name -Value $false }
    if ($transport -ne 'none') { Set-Variable -Name $transport -Value $true }
    $BodyProfile=[bool]($bits -band 1); $Standalone=[bool]($bits -band 2)
    $RootQueries=$(if ($bits -band 4) { 'queries.bin' } else { '' })
    $BackendLabels=[bool]($bits -band 8); $FirstFused=[bool]($bits -band 16)
    $rejected=$false; $calls=[Collections.Generic.List[string]]::new()
    function Resolve-Path { param($LiteralPath) $calls.Add($LiteralPath); [pscustomobject]@{ProviderPath='resolved:'+$LiteralPath} }
    try { Invoke-Expression $profileGuard[0].Extent.Text; Invoke-Expression $transportGuard[0].Extent.Text } catch { $rejected=$true }
    Invoke-Expression $qa[0].Extent.Text; Invoke-Expression $target[0].Extent.Text
    $targetArgs=@($targetScript,'capture','original','ray-dump','dawn-index','qa-output')
    if (-not $rejected) { foreach ($route in $routes) { Invoke-Expression $route.Extent.Text } }
    $rows += [pscustomobject]@{bits=$bits; transport=$transport; rejected=$rejected; target=$targetScript; args=@($targetArgs); resolves=@($calls)}
  }
}
$rows | ConvertTo-Json -Compress -Depth 4
`;
  const run = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', script], {
    env: { ...process.env, AIR_GUARD_PATH: fileURLToPath(new URL('../native/tools/profile-dawn-sky.ps1', import.meta.url)) },
    encoding: 'utf8', windowsHide: true, timeout: 15000,
  });
  assert.equal(run.status, 0, run.stderr || run.error?.message);
  const rows = JSON.parse(run.stdout); assert.equal(rows.length, 288);
  assert.equal(new Set(rows.map(row => `${row.transport}/${row.bits}`)).size, 288);
  const scripts = { ReliefWorldDomain: 'tools/relief-world-domain-dawn.mjs', ReliefCoreGrid: 'tools/relief-core-grid-dawn.mjs',
    ReliefStepObserver: 'tools/relief-step-observer-dawn.mjs', ReliefSegmentObserver: 'tools/relief-segment-observer-dawn.mjs' };
  const modeArgs = { ReliefFrame: '--frame-uniform', ReliefRootContext: '--root-context', ReliefQueryCounters: '--query-counters' };
  for (const row of rows) {
    const [enabled, standalone, queries, labels, fused] = [1, 2, 4, 8, 16].map(mask => Boolean(row.bits & mask));
    const other = row.transport !== 'none', relief = enabled || other;
    const rejected = enabled && (!standalone || !queries || labels || fused || other)
      || other && (!standalone || !queries || labels || fused) || !relief && queries;
    assert.equal(row.rejected, rejected, `${row.transport}/${row.bits}`);
    const target = enabled ? 'tools/body-query-profile-dawn.mjs' : other
      ? scripts[row.transport] ?? 'tools/relief-texture-dawn-qa.mjs' : 'tools/sky-query-color-dawn-qa.mjs';
    assert.equal(row.target, target);
    assert.deepEqual(row.args, [target, 'capture', 'original', 'ray-dump', 'dawn-index', 'qa-output',
      ...(!rejected ? [...(relief ? ['resolved:queries.bin'] : []), ...(modeArgs[row.transport] ? [modeArgs[row.transport]] : []),
        ...(labels ? ['--backend-labels'] : []), ...(fused ? ['--first-fused'] : [])] : [])]);
    assert.deepEqual(row.resolves, !rejected && relief ? ['queries.bin'] : []);
  }
});
test('BodyContinuous requires BodyProfile and appends one explicit argument without launching', options, () => {
  const script=String.raw`
$ErrorActionPreference='Stop'; $tokens=$null; $errors=$null
$ast=[System.Management.Automation.Language.Parser]::ParseFile($env:AIR_GUARD_PATH,[ref]$tokens,[ref]$errors)
if ($errors.Count) { throw ($errors | Out-String) }
$guard=@($ast.EndBlock.Statements | Where-Object { $_ -is [System.Management.Automation.Language.IfStatementAst] -and $_.Extent.Text.Contains("throw 'BodyContinuous requires") })
$route=@($ast.EndBlock.Statements | Where-Object { $_ -is [System.Management.Automation.Language.IfStatementAst] -and $_.Clauses[0].Item1.Extent.Text -eq '$BodyContinuous' })
if ($guard.Count -ne 1 -or $route.Count -ne 1) { throw 'Exact continuous guard and routing required' }
$rows=@(); for($bits=0;$bits -lt 4;$bits++) {
  $BodyContinuous=[bool]($bits -band 1);$BodyProfile=[bool]($bits -band 2);$targetArgs=@('query');$rejected=$false
  try { Invoke-Expression $guard[0].Extent.Text } catch { $rejected=$true }
  if(-not $rejected){ Invoke-Expression $route[0].Extent.Text }
  $rows += [pscustomobject]@{bits=$bits;rejected=$rejected;args=@($targetArgs)}
}; $rows | ConvertTo-Json -Compress -Depth 4
`;
  const run=spawnSync('pwsh',['-NoProfile','-NonInteractive','-Command',script],{
    env:{...process.env,AIR_GUARD_PATH:fileURLToPath(new URL('../native/tools/profile-dawn-sky.ps1',import.meta.url))},
    encoding:'utf8',windowsHide:true,timeout:15000});
  assert.equal(run.status,0,run.stderr||run.error?.message);
  const rows=JSON.parse(run.stdout);assert.equal(rows.length,4);
  rows.forEach(({bits,rejected,args})=>{assert.equal(rejected,bits===1);assert.deepEqual(args,['query',...(bits===3?['--continuous']:[])]);});
});

test('DomainMasked sixty-four AST combinations require every domain guard and select only --domain-masked', options, () => {
  const rows = inspectDomainSkipSwitches(true,true,true);
  for (const row of rows) {
    const [skip, standalone, observer, recovery, cache, masked] = [1,2,4,8,16,32].map(mask=>Boolean(row.bits&mask));
    const rejected = masked && !(standalone && observer && skip && recovery && cache)
      || cache && !(standalone && observer && skip && recovery) || recovery && !(standalone && observer && skip)
      || skip && !(standalone && observer);
    assert.equal(row.rejected,rejected);
    assert.deepEqual(row.args,['fixture','original','ray-dump','dawn-index','output','queries',
      ...(!rejected && skip ? [masked ? '--domain-masked' : cache ? '--domain-cache' : recovery ? '--domain-recovery' : '--domain-skip'] : [])]);
  }
  assert.deepEqual(rows.filter(r=>(r.bits&32)&&!r.rejected).map(r=>r.bits),[63]);
});
