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
    $n.Clauses[0].Item1.Extent.Text -eq '$BackendLabels'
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
$reportKeys = @((Assignment 'report').FindAll({ param($n)
    $n -is [System.Management.Automation.Language.HashtableAst]
}, $true)[0].KeyValuePairs | ForEach-Object { $_.Item1.Value })

$addType = @($ast.FindAll({ param($n)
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
[pscustomobject]@{ flags = $flags; labelledFlags = $labelledFlags; standalonePlan = $standalonePlan; layout = $layout; jobConfiguration = [AirGuardLayoutProbe]::Configuration(); cases = @($cases);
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
  for (const key of ['sourceAccepted', 'ordinarySceneAccepted', 'performanceAccepted', 'cleanupErrors']) assert.ok(reportKeys.includes(key));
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
