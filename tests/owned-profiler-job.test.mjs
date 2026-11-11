import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const helperURL = new URL('../native/tools/owned-profiler-job.ps1', import.meta.url);
const wrapperURL = new URL('../native/tools/profile-dawn-sky.ps1', import.meta.url);
const helper = readFileSync(helperURL, 'utf8'), wrapper = readFileSync(wrapperURL, 'utf8');
// Frozen from the original inline here-string; allow only Git's checkout EOL conversion.
const originalCSharpSha256 = '2df615a446be8f2e16f8cb6466bf0b03a77a5347497b269ebbd9f887a4f7ffe9';
const definition = source => {
  const matches = [...source.matchAll(/Add-Type -TypeDefinition @'\r?\n([\s\S]*?)\r?\n'@/g)];
  assert.equal(matches.length, 1);
  return matches[0][1];
};
function assertOriginal(source) {
  assert.equal(createHash('sha256').update(definition(source).replace(/\r\n/g, '\n')).digest('hex'), originalCSharpSha256);
}

test('shared owned job preserves original C# content and idempotent type guard', () => {
  assertOriginal(helper);
  assert.match(helper, /^# The job owns only this profiler and descendants, including an orphaned target\.\r?\nif \(-not \('AirOwnedProfilerJob' -as \[type\]\)\) \{/);
  assert.match(helper, /'@\r?\n\}\r?\n?$/);
  assert.doesNotMatch(helper, /Start-Process|Invoke-Expression|Stop-Process|Get-Process/);
});

test('sky launcher imports the shared guard locally without changing cap or cleanup ownership', () => {
  const include = ". (Join-Path $PSScriptRoot 'owned-profiler-job.ps1')";
  assert.equal(wrapper.split(include).length, 2);
  assert.doesNotMatch(wrapper, /Add-Type|public sealed class AirOwnedProfilerJob/);
  assert.ok(wrapper.indexOf(". (Join-Path $PSScriptRoot 'compile-memory.ps1')") < wrapper.indexOf(include));
  assert.ok(wrapper.indexOf(include) < wrapper.indexOf('$job = [AirOwnedProfilerJob]::new()'));
  for (const cap of ["$timer.Elapsed.TotalSeconds -gt 120", '(Get-AirAvailablePhysicalMemory) -lt 4GB',
    '$bytes -gt 256MB', '$process.WaitForExit(500)', '$process.WaitForExit(5000)']) assert.ok(wrapper.includes(cap), cap);
  assert.ok(wrapper.indexOf('$job.Dispose()') < wrapper.indexOf('$process.Terminate()'));
});

test('frozen byte guard rejects ownership, memory, inherited-handle, quoting and cleanup mutations', () => {
  for (const [before, after] of [
    ['0x2000 | 0x200', '0x2000'],
    ['6UL * 1024 * 1024 * 1024', '8UL * 1024 * 1024 * 1024'],
    ['new IntPtr(0x20002)', 'new IntPtr(0x20003)'],
    ['new IntPtr(0x2000D)', 'new IntPtr(0x2000C)'],
    ['0x08080004', '0x08080000'],
    ['slashes*2+1', 'slashes+1'],
    ['TerminateJobObject(handle, 1)', 'TerminateJobObject(handle, 0)'],
  ]) {
    assert.ok(helper.includes(before), before);
    assert.throws(() => assertOriginal(helper.replace(before, after)));
  }
});

test('PowerShell AST parses launcher and shared guard without executing or compiling either',
  {skip: process.platform !== 'win32'}, () => {
    const script = String.raw`
$ErrorActionPreference='Stop'
$rows=@()
foreach($path in @($env:AIR_JOB_HELPER,$env:AIR_JOB_WRAPPER)) {
  $tokens=$null; $errors=$null
  $ast=[System.Management.Automation.Language.Parser]::ParseFile($path,[ref]$tokens,[ref]$errors)
  if($errors.Count){throw ($errors | Out-String)}
  $addType=@($ast.FindAll({param($node) $node -is [System.Management.Automation.Language.CommandAst] -and $node.GetCommandName() -eq 'Add-Type'},$true))
  $dots=@($ast.FindAll({param($node) $node -is [System.Management.Automation.Language.CommandAst] -and $node.InvocationOperator -eq [System.Management.Automation.Language.TokenKind]::Dot},$true))
  $rows += [pscustomobject]@{addTypeCount=$addType.Count; dots=@($dots | ForEach-Object {$_.Extent.Text}); statements=@($ast.EndBlock.Statements | ForEach-Object {$_.GetType().Name})}
}
ConvertTo-Json -InputObject $rows -Depth 4 -Compress
`;
    const run = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', script], {
      env: {...process.env, AIR_JOB_HELPER: fileURLToPath(helperURL), AIR_JOB_WRAPPER: fileURLToPath(wrapperURL)},
      encoding: 'utf8', windowsHide: true, timeout: 15000,
    });
    assert.equal(run.status, 0, run.stderr || run.error?.message);
    const [shared, sky] = JSON.parse(run.stdout);
    assert.equal(shared.addTypeCount, 1);
    assert.deepEqual(shared.statements, ['IfStatementAst']);
    assert.deepEqual(shared.dots, []);
    assert.equal(sky.addTypeCount, 0);
    assert.ok(sky.dots.includes(". (Join-Path $PSScriptRoot 'owned-profiler-job.ps1')"));
  });
