import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const path = new URL('../native/tools/measure-dawn-compile.ps1', import.meta.url);
const source = readFileSync(path, 'utf8');

test('watchdog chooses one Node executable and starts only a hidden owned child', () => {
  assert.match(source, /Get-Command node -CommandType Application \| Select-Object -First 1/);
  assert.match(source, /Start-Process -FilePath \$node[^\n]+-WindowStyle Hidden/);
  assert.match(source, /\$ownedPid = \$process.Id/);
  assert.match(source, /processId = \$ownedPid; nodePath = \$node/);
  assert.doesNotMatch(source, /Stop-Process|taskkill|Remove-Item|Set-ExecutionPolicy/);
});

test('watchdog has finite resource caps and never replaces an existing result', () => {
  assert.match(source, /if \(Test-Path -LiteralPath \$output\) \{ throw/);
  assert.match(source, /WorkingSet64 -gt 6GB/);
  assert.match(source, /\$free -lt 4GB/);
  assert.match(source, /Elapsed.TotalSeconds -ge 120/);
  assert.match(source, /if \(-not \$process.HasExited\) \{ \$process.Kill\(\); \$process.WaitForExit\(\) \}/);
});

test('watchdog accepts compilation only, with exact stage and explicit hardware result', () => {
  for (const condition of ["$exitCode -eq 0", '$records.Count -eq 2',
    '$records[0].backend -eq $Backend', '$records[0].stage -eq $Stage',
    '$records[1].ok -eq $true', '$records[1].compileOnly -eq $true',
    '$records[1].image -eq $false', '$null -eq $records[1].fps',
    '$records[1].adapterInfo.isFallbackAdapter -eq $false', '@($records[1].errors).Count -eq 0']) {
    assert.ok(source.includes(condition), condition);
  }
  assert.match(source, /if \(\$outcome -notin @\('compiled', 'queries-verified'\)\) \{ exit 1 \}/);
});

test('PowerShell parser accepts watchdog', { skip: process.platform !== 'win32' }, () => {
  const result = spawnSync('powershell.exe', ['-NoProfile', '-Command',
    '$tokens=$null; $errors=$null; [void][System.Management.Automation.Language.Parser]::ParseInput([Console]::In.ReadToEnd(),[ref]$tokens,[ref]$errors); if ($errors.Count) { $errors | Out-String | Write-Error; exit 1 }'],
  { input: source, encoding: 'utf8', timeout: 15000, windowsHide: true });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
});
