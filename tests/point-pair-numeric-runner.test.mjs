import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { runPointPairNumeric as run } from '../tools/run-point-pair-numeric.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const word = value => new Uint32Array(new Float32Array([value]).buffer)[0];
const json = async (path, value) => writeFile(path, JSON.stringify(value));
async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'air-point-pair-runner-'));
  t.after(() => rm(dir, { recursive: true, force: true })); // Own fresh temporary directory only.
  const codes = { original: 'original mock WGSL', candidate: 'candidate mock WGSL' };
  const receipt = { schema: 1, count: 3, fixtureCount: 8,
    codeSHA256: Object.fromEntries(Object.entries(codes).map(([k, v]) => [k, sha(v)])), scenarios: [] };
  for (const [name, version] of [['v3-actor', 3], ['v4-overlapping', 4], ['v4-separated', 4]]) {
    const files = { cases: `${name}-cases.bin`, camera: `${name}-camera.bin`, relief: `${name}-relief.bin` };
    const data = { cases: new Uint8Array(32).fill(1), camera: new Uint8Array(16).fill(2), relief: new Uint8Array(64).fill(3) };
    const scenario = { name, version, parentVersion: 1, count: 1, files, fixtures: {},
      controlFile: version === 4 ? `${name}-camera-zero.bin` : null, inputSHA256: {} };
    for (const key of Object.keys(files)) {
      await writeFile(join(dir, files[key]), data[key]); scenario.inputSHA256[key] = sha(data[key]);
    }
    if (version === 4) {
      const control = new Uint8Array(64).fill(4); await writeFile(join(dir, scenario.controlFile), control);
      scenario.inputSHA256.control = sha(control);
    }
    for (const arm of version === 4 ? ['original', 'candidate', 'camera-zero'] : ['original', 'candidate']) {
      const name = `${scenario.name}-${arm}.json`; scenario.fixtures[arm] = name;
      await json(join(dir, name), { schema: 1, entryPoint: 'pointPairNumericMain', code: codes[arm === 'original' ? 'original' : 'candidate'],
        buffers: [{ id: 'cases', path: files.cases, kind: 'storage' }, { id: 'result', size: 64, kind: 'storage' },
          { id: 'camera', path: files.camera, kind: 'uniform' },
          { id: 'relief', path: arm === 'camera-zero' ? scenario.controlFile : files.relief, kind: 'storage' }],
        groups: [[{ binding: 0, buffer: 'cases' }, { binding: 1, buffer: 'result' },
          { binding: 2, buffer: 'camera' }, { binding: 18, buffer: 'relief' }]],
        dispatch: [1, 1, 1], output: 'result', outputBytes: 64,
        completion: { strideWords: 16, offsetWords: 15, value: 0x70707231 } });
    }
    receipt.scenarios.push(scenario);
  }
  await json(join(dir, 'receipt.json'), receipt);
  return { dir, receipt, save: () => json(join(dir, 'receipt.json'), receipt) };
}
function report(control) {
  return { schema: 1, status: 'PASS', errors: [], completionRecords: 1,
    words: [...[control ? 2 : 1, 0, 0, 0, 0, 0, 1, 0, 50, 0, 1, 0].map(word), 1, 0, 0, 0x70707231] };
}
async function success(executable, [fixturePath, outputPath]) {
  assert.equal(executable, process.execPath);
  const fixture = JSON.parse(await readFile(fixturePath, 'utf8'));
  await json(outputPath, report(fixture.buffers.some(b => b.path?.endsWith('camera-zero.bin'))));
  return { exitCode: 0 };
}

test('serial fresh invocations bind each fixture/input/report and enforce v4-only controls', async t => {
  const h = await setup(t), invocations = []; let active = 0;
  const execute = async (exe, args) => {
    assert.equal(active++, 0); invocations.push([...args]);
    try { return await success(exe, args); } finally { active--; }
  };
  const result = await run(h.dir, process.execPath, { execute });
  assert.equal(result.status, 'PASS'); assert.equal(result.count, 3); assert.equal(invocations.length, 8);
  assert.deepEqual(result.comparisons.map(s => s.comparison.changedControlFields), [0, 1, 1]);
  assert.equal(new Set(result.reports.map(r => r.reportPath)).size, 8);
  for (const r of result.reports) {
    assert.equal(dirname(r.reportPath), result.runDirectory);
    assert.equal(r.fixtureSHA256, sha(await readFile(r.fixturePath)));
    assert.equal(r.reportSHA256, sha(await readFile(r.reportPath)));
    const scenario = h.receipt.scenarios.find(s => s.name === r.scenario);
    assert.deepEqual(r.inputSHA256, { cases: scenario.inputSHA256.cases, camera: scenario.inputSHA256.camera,
      relief: scenario.inputSHA256[r.arm === 'camera-zero' ? 'control' : 'relief'] });
    assert.equal(r.codeSHA256, h.receipt.codeSHA256[r.arm === 'original' ? 'original' : 'candidate']);
  }
  assert.deepEqual(JSON.parse(await readFile(join(result.runDirectory, 'result.json'), 'utf8')), result);
  const again = await run(h.dir, process.execPath, { execute: success });
  assert.notEqual(again.runDirectory, result.runDirectory);
  assert.equal(again.reports.some(r => result.reports.some(old => old.reportPath === r.reportPath)), false);
});

test('stale old report cannot satisfy a missing new output', async t => {
  const h = await setup(t), old = join(h.dir, 'old-report.json'); await json(old, report(false));
  await assert.rejects(run(h.dir, process.execPath, { execute: async () => ({ exitCode: 0 }) }), /report missing/);
  assert.equal(JSON.parse(await readFile(old, 'utf8')).status, 'PASS');
});

test('v4 missing control fixture or hash rejects before any child; no null-control bypass', async t => {
  for (const mutate of [s => delete s.fixtures['camera-zero'], s => s.controlFile = null,
    s => delete s.inputSHA256.control]) {
    const h = await setup(t); mutate(h.receipt.scenarios[1]); await h.save(); let calls = 0;
    await assert.rejects(run(h.dir, process.execPath, { execute: async () => { calls++; } }), /fixtures\/control missing/);
    assert.equal(calls, 0);
  }
});

test('code drift, all payload classes including camera-zero, and wrong bindings reject preflight', async t => {
  for (const target of ['code', 'cases', 'camera', 'relief', 'control', 'binding']) {
    const h = await setup(t), s = h.receipt.scenarios[1]; let calls = 0;
    if (target === 'code' || target === 'binding') {
      const path = join(h.dir, s.fixtures.candidate), fixture = JSON.parse(await readFile(path, 'utf8'));
      if (target === 'code') fixture.code += '//drift'; else fixture.groups[0][0].binding = 7;
      await json(path, fixture);
    } else await writeFile(join(h.dir, target === 'control' ? s.controlFile : s.files[target]), new Uint8Array(16));
    await assert.rejects(run(h.dir, process.execPath, { execute: async () => { calls++; } }), /hash mismatch|buffer\/binding mismatch/);
    assert.equal(calls, 0);
  }
});

test('every child rechecks the entire cohort, even unused later inputs and failed children', async t => {
  for (const target of ['payload', 'fixture', 'receipt']) {
    const h = await setup(t); let calls = 0;
    await assert.rejects(run(h.dir, process.execPath, { execute: async (exe, args) => {
      calls++; await success(exe, args);
      const path = target === 'payload' ? h.receipt.scenarios[2].controlFile
        : target === 'fixture' ? h.receipt.scenarios[2].fixtures.candidate : 'receipt.json';
      await writeFile(join(h.dir, path), 'mutated');
      if (target === 'receipt') throw Error('child failed too');
      return { exitCode: 0 };
    } }), /mutated/);
    assert.equal(calls, 1);
  }
});

test('child failure never retries; invalid/missing completion and nondiscriminating controls reject', async t => {
  for (const mode of ['exit', 'throw', 'stamp', 'control']) {
    const h = await setup(t); let calls = 0;
    await assert.rejects(run(h.dir, process.execPath, { execute: async (exe, args) => {
      calls++;
      if (mode === 'exit') return { exitCode: 1 };
      if (mode === 'throw') throw Error('mock executor failure');
      const r = report(false); if (mode === 'stamp') r.words[15] = 0;
      await json(args[1], r); return { exitCode: 0 };
    } }), /Executor failed|mock executor failure|stamp missing|did not discriminate/);
    if (mode === 'exit' || mode === 'throw') assert.equal(calls, 1);
    for (const name of await readdir(h.dir)) if (name.startsWith('run-')) {
      assert.equal((await readdir(join(h.dir, name))).includes('result.json'), false);
    }
  }
});

test('later report replacement is detected, and executor must be absolute', async t => {
  const h = await setup(t); let old;
  await assert.rejects(run(h.dir, 'relative.exe', { execute: success }), /absolute executor/);
  await assert.rejects(run(h.dir, process.execPath, { execute: async (exe, args) => {
    if (old) await json(old, report(true));
    else old = args[1];
    return success(exe, args);
  } }), /Report mutated/);
});
