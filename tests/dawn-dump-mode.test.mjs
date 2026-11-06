import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import * as dawn from '../tools/dawn-capture-compile.mjs';

const modulePath = resolve('unused-webgpu/index.js');
const args = (backend = 'd3d12') => ['unused.airspc', backend, dawn.STAGES[0], modulePath];

test('Dawn defaults preserve backend-only options; dump adds exactly one safe toggle', () => {
  assert.equal(typeof dawn.dawnCreateOptions, 'function');
  for (const backend of ['d3d12', 'vulkan']) {
    assert.deepEqual(dawn.dawnCreateOptions(backend), [`backend=${backend}`]);
    assert.deepEqual(dawn.dawnCreateOptions(backend, false), [`backend=${backend}`]);
  }
  assert.deepEqual(dawn.dawnCreateOptions('d3d12', true), [
    'backend=d3d12', 'enable-dawn-features=dump_shaders',
  ]);
});

test('Dawn options reject unsupported backends, nonboolean modes and Vulkan dumps', () => {
  for (const backend of [undefined, null, '', 'D3D12', 'metal', 'vulkan ', {}, ['d3d12']]) {
    assert.throws(() => dawn.dawnCreateOptions(backend));
  }
  for (const value of [null, 0, 1, '', 'false', 'true', [], {}, new Boolean(true)]) {
    assert.throws(() => dawn.dawnCreateOptions('d3d12', value));
  }
  assert.throws(() => dawn.dawnCreateOptions('vulkan', true), /d3d12/i);
});

test('CLI accepts exact four arguments or the exact trailing dump switch', () => {
  for (const backend of ['d3d12', 'vulkan']) {
    assert.deepEqual(dawn.parseArgs(args(backend)), {
      file: 'unused.airspc', backend, stageId: dawn.STAGES[0], modulePath, dumpShaders: false,
    });
  }
  assert.deepEqual(dawn.parseArgs([...args(), '--dump-shaders']), {
    file: 'unused.airspc', backend: 'd3d12', stageId: dawn.STAGES[0], modulePath, dumpShaders: true,
  });
});

function invalidArgs() {
  return [
    [], args().slice(0, 3), [...args(), '--dump-shaders', '--dump-shaders'],
    ...['--dump-shader', '--Dump-Shaders', '--dump-shaders=true', '--dump-shaders ', '', true,
      '--allow-unsafe-apis', '--disable-validation'].map(flag => [...args(), flag]),
    ['--dump-shaders', ...args()], [...args('vulkan'), '--dump-shaders'],
    args('metal'), ['unused.airspc', 'd3d12', 'unknown', modulePath],
    ['unused.airspc', 'd3d12', dawn.STAGES[0], './index.js'],
  ];
}

test('invalid CLI combinations reject before capture IO or module/GPU access', async () => {
  let imported = false;
  for (const input of invalidArgs()) {
    let parseError;
    try { dawn.parseArgs(input); } catch (error) { parseError = error; }
    assert.ok(parseError, `must reject ${JSON.stringify(input)}`);
    await assert.rejects(dawn.main(input, {
      importModule: async () => { imported = true; throw Error('must not import'); },
      log: () => assert.fail('must not log provenance before valid arguments'),
    }), error => {
      assert.equal(error.message, parseError.message);
      assert.notEqual(error.code, 'ENOENT', 'argument error must precede opening nonexistent capture');
      return true;
    });
  }
  assert.equal(imported, false);
});

async function captureFixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'air-dawn-dump-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const metadata = {
    schemaVersion: 1, kind: 'single-frame-specular-capture', validationErrors: [],
    transport: { plan: { recordStride: 384 }, passGrouping: 'grouped' },
    manifest: { stages: dawn.STAGES.map(id => ({
      id, entryPoint: 'specularMain', code: '@compute @workgroup_size(1) fn specularMain() {}',
      bindGroups: [{ entries: [] }],
    })) },
  };
  const json = Buffer.from(JSON.stringify(metadata));
  const header = Buffer.alloc(16);
  header.write('AIRSPC01');
  header.writeUInt32LE(json.length, 8);
  header.writeUInt32LE(0, 12);
  const file = join(directory, 'fixture.airspc');
  await writeFile(file, Buffer.concat([header, json]));
  return file;
}

function fakeGpu() {
  let lost;
  const scopes = [];
  const device = {
    lost: new Promise(resolveLost => { lost = resolveLost; }),
    addEventListener() {}, removeEventListener() {},
    pushErrorScope(scope) { scopes.push(scope); },
    async popErrorScope() { return null; },
    createBindGroupLayout: descriptor => descriptor,
    createPipelineLayout: descriptor => descriptor,
    createShaderModule: () => ({ getCompilationInfo: async () => ({ messages: [] }) }),
    createComputePipelineAsync: async () => ({}),
    destroy() { lost({ reason: 'destroyed' }); },
  };
  return { scopes, requestAdapter: async () => ({
    info: { isFallbackAdapter: false },
    limits: Object.fromEntries(['maxStorageBuffersPerShaderStage', 'maxStorageTexturesPerShaderStage',
      'maxSampledTexturesPerShaderStage', 'maxUniformBuffersPerShaderStage', 'maxSamplersPerShaderStage']
      .map(key => [key, 8])),
    requestDevice: async () => device,
  }) };
}

for (const [backend, dumpShaders] of [['d3d12', false], ['vulkan', false], ['d3d12', true]]) {
  test(`main forwards exact options and reports mode (${backend}, dump=${dumpShaders}); mock GPU only`, async t => {
    const file = await captureFixture(t);
    const gpu = fakeGpu();
    const created = [], records = [];
    const input = [file, backend, dawn.STAGES[0], modulePath];
    if (dumpShaders) input.push('--dump-shaders');
    const result = await dawn.main(input, {
      importModule: async () => ({ create: options => { created.push(options); return gpu; } }),
      log: line => records.push(JSON.parse(line)),
    });
    assert.deepEqual(created, [dumpShaders
      ? ['backend=d3d12', 'enable-dawn-features=dump_shaders'] : [`backend=${backend}`]]);
    assert.deepEqual(gpu.scopes, ['validation']);
    assert.equal(records.length, 2);
    assert.equal(records[0].event, 'provenance');
    assert.equal(records[0].backend, backend);
    assert.equal(records[0].dumpShaders, dumpShaders);
    assert.equal(result.dumpShaders, dumpShaders);
    assert.equal(result.ok, true);
    assert.deepEqual(records[1], result);
    for (const record of records) {
      assert.equal(record.compileOnly, true);
      assert.equal(record.image, false);
      assert.equal(record.fps, null);
    }
  });
}

test('main source routes create through the validated helper', async () => {
  const source = await readFile(new URL('../tools/dawn-capture-compile.mjs', import.meta.url), 'utf8');
  assert.match(source, /api\.create\(dawnCreateOptions\(options\.backend,\s*options\.dumpShaders\)\)/);
});

test('CLI source sends JSON to stderr only for the exact dump-mode invocation', async () => {
  const source = await readFile(new URL('../tools/dawn-capture-compile.mjs', import.meta.url), 'utf8');
  const cli = source.slice(source.lastIndexOf('\nif (process.argv[1]'));
  assert.match(cli, /const args = process\.argv\.slice\(2\);/);
  assert.match(cli, /const log = args\.length === 5 && args\[4\] === '--dump-shaders' \? console\.error : console\.log;/);
  assert.match(cli, /main\(args,\s*\{\s*standalone:\s*true,\s*log\s*\}\)/);
  assert.doesNotMatch(cli, /process\.stdout\s*=|process\.stdout\.write\s*=/,
    'native stdout must not be redirected or rewritten to recover JSON');
});

test('PowerShell guard source retains opt-in, combined 16 MiB log cap and strict record prefixes', async () => {
  const source = await readFile(new URL('../native/tools/measure-dawn-compile.ps1', import.meta.url), 'utf8');
  assert.match(source, /\[switch\]\s*\$DumpShaders/);
  assert.match(source, /if\s*\(\$DumpShaders\s+-and\s+\$Backend\s+-ne\s+'d3d12'\)\s*\{\s*throw/);
  assert.match(source, /if\s*\(\$DumpShaders\)\s*\{\s*\$childArguments\s*\+=\s*'--dump-shaders'/);
  assert.ok((source.match(/Get-Item\s+-LiteralPath\s+\$stdout,\$stderr\)\.Length\s*\|\s*Measure-Object\s+-Sum/g) ?? []).length >= 2,
    'both running and final cap checks must count stdout plus stderr');
  assert.ok((source.match(/\$logBytes\s+-gt\s+16MB/g) ?? []).length >= 2,
    'log cap must be checked during execution and after exit');
  assert.match(source, /\$limit\s*=\s*'log-size'/);
  assert.match(source, /dumpShaders\s*=\s*\[bool\]\$DumpShaders;\s*maxLogMiB\s*=\s*16/);
  assert.match(source, /\$records\[0\]\.dumpShaders\s+-eq\s+\[bool\]\$DumpShaders/);
  assert.match(source, /\$records\[1\]\.dumpShaders\s+-eq\s+\[bool\]\$DumpShaders/);
  assert.match(source, /Where-Object\s*\{\s*\$_\.StartsWith\('\{"event":'\)\s+-or\s*\$_\.StartsWith\('\{"ok":'\)\s*\}\s*\|\s*ForEach-Object\s*\{\s*ConvertFrom-Json\s+\$_\s*\}/);
  assert.doesNotMatch(source, /StartsWith\('\{'\)/, 'arbitrary HLSL braces are not JSON records');
});

test('PowerShell source reads whole prefixed JSON lines from the mode-selected stream', async () => {
  const source = await readFile(new URL('../native/tools/measure-dawn-compile.ps1', import.meta.url), 'utf8');
  assert.match(source, /-RedirectStandardOutput\s+\$stdout\s+-RedirectStandardError\s+\$stderr/);
  assert.match(source, /\$recordLog\s*=\s*if\s*\(\$DumpShaders\)\s*\{\s*\$stderr\s*\}\s*else\s*\{\s*\$stdout\s*\}/);
  assert.match(source, /\$records\s*=\s*@\(Get-Content\s+-LiteralPath\s+\$recordLog\s*\|\s*Where-Object\s*\{\s*\$_\.StartsWith\('\{"event":'\)\s+-or\s*\$_\.StartsWith\('\{"ok":'\)\s*\}\s*\|\s*ForEach-Object\s*\{\s*ConvertFrom-Json\s+\$_\s*\}\)/,
    'parse original complete record lines, not JSON substrings extracted from disassembly');
  assert.match(source, /\$records\.Count\s+-eq\s+2/);
});

test('both compile guards source the shared local memory helper instead of CIM', async () => {
  for (const name of ['measure-dawn-compile.ps1', 'measure-dxc-source.ps1']) {
    const source = await readFile(new URL(`../native/tools/${name}`, import.meta.url), 'utf8');
    assert.match(source, /^\.\s*\(Join-Path\s+\$PSScriptRoot\s+'compile-memory\.ps1'\)/m, name);
    assert.match(source, /\$free\s*=\s*Get-AirAvailablePhysicalMemory\b/, name);
    assert.doesNotMatch(source, /Get-CimInstance|Get-WmiObject/i, name);
    assert.match(source, /\$free\s+-lt\s+4GB/, name);
  }
  const helper = await readFile(new URL('../native/tools/compile-memory.ps1', import.meta.url), 'utf8');
  assert.match(helper, /GlobalMemoryStatusEx/);
  assert.match(helper, /DllImport\("kernel32\.dll",\s*SetLastError\s*=\s*true\)/);
  assert.doesNotMatch(helper, /Get-CimInstance|Get-WmiObject|\$PSScriptRoot/i);
});

function runPowerShell(script) {
  const result = spawnSync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', '-'], {
    input: `${script}\n`, encoding: 'utf8', timeout: 15_000, maxBuffer: 64 * 1024, windowsHide: true,
  });
  assert.ifError(result.error);
  assert.equal(result.signal, null, 'PowerShell must finish within 15 seconds');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr.trim(), '');
  return result.stdout.trim();
}

const psStringFromSource = source =>
  `[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(source).toString('base64')}'))`;

test('Windows memory helper returns positive UInt64 bytes within 15 seconds', {
  skip: process.platform !== 'win32',
}, async () => {
  const source = await readFile(new URL('../native/tools/compile-memory.ps1', import.meta.url), 'utf8');
  // Load from stdin, not a temporary .ps1 or a path-dependent execution context.
  const output = runPowerShell(`$ErrorActionPreference = 'Stop'; try { $helper = [ScriptBlock]::Create((${psStringFromSource(source)})); . $helper; . $helper; $bytes = Get-AirAvailablePhysicalMemory; if ($bytes -isnot [UInt64] -or $bytes -le 0) { throw 'Expected positive UInt64 available physical bytes' }; [Console]::Out.WriteLine($bytes.ToString([Globalization.CultureInfo]::InvariantCulture)); exit 0 } catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }`);
  assert.match(output, /^[1-9][0-9]*$/);
  assert.ok(BigInt(output) <= (1n << 64n) - 1n);
});

test('Windows PowerShell parser accepts DXC guard without executing it', {
  skip: process.platform !== 'win32',
}, async () => {
  const source = await readFile(new URL('../native/tools/measure-dxc-source.ps1', import.meta.url), 'utf8');
  const output = runPowerShell(`$ErrorActionPreference = 'Stop'; try { $tokens = $null; $errors = $null; $null = [Management.Automation.Language.Parser]::ParseInput((${psStringFromSource(source)}), [ref]$tokens, [ref]$errors); if ($errors.Count -ne 0) { throw ($errors | Out-String) }; [Console]::Out.WriteLine('parsed'); exit 0 } catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }`);
  assert.equal(output, 'parsed');
});
