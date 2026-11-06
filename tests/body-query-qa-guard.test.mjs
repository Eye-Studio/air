import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { gunzipSync } from 'node:zlib';

const guardPath = fileURLToPath(new URL('../native/tools/measure-dawn-compile.ps1', import.meta.url));
const base = () => ({ name: 'runtime-good', runtime: true, stage: 'bodyQuery', exit: 0, rows: [
  { event: 'provenance', backend: 'd3d12', stage: 'bodyQuery', entryPoint: 'bodyQueryMain', sourceMode: 'body-query-runtime-qa',
    selectedCodeSHA256: 'a'.repeat(64), dumpShaders: false, compileOnly: false },
  { ok: true, sourceMode: 'body-query-runtime-qa', dumpShaders: false, compileOnly: false, image: false, fps: null,
    adapterInfo: { isFallbackAdapter: false }, errors: [], numericVerified: true, changedInputsVerified: true,
    omissionVerified: true, queryCount: 2, positiveRoots: 1, mismatches: 0, nonfinite: 0, changedMisses: 2, omittedPoison: 2 },
] });

test('actual PowerShell acceptance block distinguishes runtime proof, failed controls and compile-only modes', { skip: process.platform !== 'win32' }, () => {
  const cases = [base()];
  const bad = [c => c.exit = 1, c => c.rows.pop(), c => c.rows[1].ok = false,
    c => c.rows[1].numericVerified = false, c => c.rows[1].numericVerified = 'true',
    c => c.rows[1].changedInputsVerified = false, c => c.rows[1].omissionVerified = false,
    c => c.rows[1].queryCount = 0, c => c.rows[1].queryCount = 65537, c => c.rows[1].queryCount = '2',
    c => c.rows[1].positiveRoots = 0, c => c.rows[1].changedMisses = 1, c => c.rows[1].omittedPoison = 1,
    c => c.rows[1].mismatches = 1, c => c.rows[1].nonfinite = 1, c => c.rows[1].errors.push('GPU failure'),
    c => c.rows[1].compileOnly = true, c => c.rows[1].compileOnly = 'false',
    c => c.rows[1].adapterInfo.isFallbackAdapter = 'false', c => c.rows[1].sourceMode = 'body-query-prototype'];
  bad.forEach((change, index) => { const c = base(); change(c); c.name = `reject-${index}`; cases.push(c); });
  for (const [stage, mode, entryPoint] of [['bodyQuery', 'body-query-prototype', 'bodyQueryMain'], ['specularPrepare', 'captured-stage', 'specularMain']]) {
    const c = base(); c.name = `compile-${stage}`; c.runtime = false; c.stage = stage;
    Object.assign(c.rows[0], { stage, sourceMode: mode, entryPoint, compileOnly: true });
    Object.assign(c.rows[1], { sourceMode: mode, compileOnly: true }); cases.push(c);
  }
  const context = base(); context.name = 'compile-context'; context.runtime = false;
  context.context = true; context.dump = true;
  for (const row of context.rows) Object.assign(row, { sourceMode: 'body-query-root-context', compileOnly: true, dumpShaders: true });
  cases.push(context);
  const mismatchedContext = structuredClone(context); mismatchedContext.name = 'reject-context-mode';
  mismatchedContext.context = false; cases.push(mismatchedContext);
  cases.push({ name: 'compile-retained-context', runtime: false, stage: 'bodyQuery', exit: 0, context: true, dump: true,
    rows: gunzipSync(readFileSync(new URL('../docs/evidence/relief-root-context-20261106/candidate-compiler-stderr.log.gz', import.meta.url)),
      { maxOutputLength: 65536 }).toString('utf8').trim().split(/\r?\n/).map(line => JSON.parse(line)) });
  const actualPath = new URL('../.air-agents/body-query-runtime-artifacts-20261106/stdout.log', import.meta.url);
  if (existsSync(actualPath)) cases.push({ name: 'actual-retained-run', runtime: true, stage: 'bodyQuery', exit: 0,
    rows: readFileSync(actualPath, 'utf8').trim().split(/\r?\n/).map(line => JSON.parse(line)) });
  const script = `$inputData=[Console]::In.ReadToEnd()|ConvertFrom-Json;
$tokens=$null; $errors=$null;
$ast=[System.Management.Automation.Language.Parser]::ParseFile('${guardPath.replaceAll("'", "''")}',[ref]$tokens,[ref]$errors);
if($errors.Count){throw 'Guard parse failed'}
$block=$ast.Find({param($n) $n -is [System.Management.Automation.Language.IfStatementAst] -and $n.Extent.Text.StartsWith('if ($exitCode -eq 0')},$true);
if(-not $block){throw 'Missing acceptance block'}
$results=foreach($case in $inputData){
  $records=@($case.rows); $exitCode=$case.exit; $runtimeQa=$case.runtime; $Stage=$case.stage;
  $Backend='d3d12'; $DumpShaders=[bool]$case.dump; $RootContext=[bool]$case.context; $outcome='failed';
  . ([scriptblock]::Create($block.Extent.Text));
  [pscustomobject]@{name=$case.name;outcome=$outcome}
}
$results|ConvertTo-Json -Compress`;
  const result = spawnSync('powershell.exe', ['-NoProfile', '-Command', script],
    { input: JSON.stringify(cases), encoding: 'utf8', windowsHide: true, timeout: 15000 });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  for (const row of JSON.parse(result.stdout)) {
    const expected = row.name.startsWith('reject-') ? 'failed' : row.name.startsWith('compile-') ? 'compiled' : 'queries-verified';
    assert.equal(row.outcome, expected, row.name);
  }
});
