import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { REGIONAL_HEIGHT_ORIGINAL, REGIONAL_HEIGHT_ELIDED, REGIONAL_HEIGHT_SINGLE_CALL, reliefRegionalElisionSource,
  reliefRegionalElisionCapture } from '../tools/relief-regional-elision-capture.mjs';

const { builder } = await loadRayTransport('specular'), range = builder.functionRange;
const path = fileURLToPath(new URL('../.air-agents/relief-wrap-217-20261106.airspc', import.meta.url));
const bytes = existsSync(path) ? readFileSync(path) : null;
const parse = b => JSON.parse(b.subarray(16, 16 + b.readUInt32LE(8)));
const meta = bytes && parse(bytes);

test('only exact canonical regional function transforms, reversibly', () => {
  const source = readFileSync(new URL('../shaders/webgpu/global-relief.js', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const output = reliefRegionalElisionSource(source, range);
  assert.equal(output.replace(REGIONAL_HEIGHT_ELIDED, REGIONAL_HEIGHT_ORIGINAL), source);
  assert.throws(() => reliefRegionalElisionSource(output, range));
  assert.throws(() => reliefRegionalElisionSource(source.replace('coordinate * 60.0', 'coordinate * 30.0'), range));
  assert.ok(REGIONAL_HEIGHT_ELIDED.includes('weight == 1.0 && abs(fine) >= 1.17549435e-38'));
});

test('single-call form retains one fallback and exact fine expressions', () => {
  assert.equal(REGIONAL_HEIGHT_SINGLE_CALL.split('globalReliefCoarseHeight(lat, lon)').length, 2);
  for (const line of REGIONAL_HEIGHT_ORIGINAL.split('\n').map(x => x.trim())) {
    if (/^let (?:cell|ij|f |offset|rowA|rowB)/.test(line)) assert.ok(REGIONAL_HEIGHT_SINGLE_CALL.includes(line));
  }
  assert.ok(REGIONAL_HEIGHT_SINGLE_CALL.includes('if (!(weight <= 0.0))'));
});

test('finite F32 mix model retains transition/zero/subnormal paths and unit-weight values', () => {
  const f = Math.fround, mix = (a, b, w) => f(f(a * f(1 - w)) + f(b * w));
  const bits = v => { const b = Buffer.alloc(4); b.writeFloatLE(v); return b.readUInt32LE(); };
  let elisions = 0, fallbacks = 0;
  for (const a of [-12000, -100, -0, 0, 100, 10000]) {
    for (const b of [-12000, -1, -(2 ** -126), -0, 0, 2 ** -149, 2 ** -126, 1, 10000]) {
      for (const w of [0, 0.00001, 0.5, f(1 - 2 ** -24), 1]) {
        const admit = w === 1 && Math.abs(b) >= 2 ** -126;
        const next = admit ? b : mix(a, b, w);
        assert.equal(bits(next), bits(mix(a, b, w)));
        if (admit) elisions++; else fallbacks++;
      }
    }
  }
  assert.ok(elisions > 0 && fallbacks > 0);
});

function executeHeight(source, { enabled = true, weight = 1, fine = 7, coarse = 19 } = {}) {
  const calls = [];
  const body = source.slice(source.indexOf('{') + 1, -1);
  const run = new Function('globalRelief', 'globalReliefCoarseHeight', 'globalReliefFineCoordinate',
    'globalReliefFineWeight', 'vec2f', 'vec2i', 'floor', 'fract', 'i32',
    'globalReliefReadElev', 'mix', 'abs', 'lat', 'lon', body);
  const packet = Array(10).fill(0); packet[9] = enabled ? 16 : 0;
  const f = Math.fround;
  const value = run(packet, () => { calls.push('coarse'); return coarse; },
    () => { calls.push('coordinate'); return 0; }, () => weight, v => v,
    v => ({ x: v, y: v }), Math.floor, () => ({ x: 0.25, y: 0.5 }), Math.trunc,
    offset => { calls.push(offset); return fine; },
    (a, b, w) => f(f(a * f(1 - w)) + f(b * w)), Math.abs, 0, 0);
  return { value, calls };
}

test('execute both actual function bodies: only exact normal unit-weight path skips coarse', () => {
  for (const enabled of [false, true]) for (const weight of [0, 0.5, 1, NaN]) {
    for (const fine of [7, -0, 2 ** -149]) {
      const input = { enabled, weight, fine };
      const before = executeHeight(REGIONAL_HEIGHT_ORIGINAL, input);
      for (const code of [REGIONAL_HEIGHT_ELIDED, REGIONAL_HEIGHT_SINGLE_CALL]) {
        const next = executeHeight(code, input);
        assert.ok(Object.is(next.value, before.value));
        const elided = enabled && weight === 1 && Math.abs(fine) >= 2 ** -126;
        assert.equal(next.calls.filter(x => x === 'coarse').length, elided ? 0 : 1);
        assert.deepEqual(next.calls.filter(Number.isInteger), before.calls.filter(Number.isInteger));
      }
    }
  }
});

for (const singleCall of [false, true]) test(`resources/schedule/math preserved, singleCall=${singleCall}`, { skip: !bytes }, () => {
  const output = reliefRegionalElisionCapture(bytes, range, { singleCall }), next = parse(output);
  assert.deepEqual(output.subarray(16 + output.readUInt32LE(8)), bytes.subarray(16 + bytes.readUInt32LE(8)));
  for (const [i, stage] of next.manifest.stages.entries()) {
    if ([1, 2, 3].includes(i)) stage.code = stage.code.replace(singleCall ? REGIONAL_HEIGHT_SINGLE_CALL : REGIONAL_HEIGHT_ELIDED, REGIONAL_HEIGHT_ORIGINAL);
  }
  assert.deepEqual(next, meta);
  assert.throws(() => reliefRegionalElisionCapture(output, range));
});

test('Expand-only scope leaves Solar, Lighting, Prepare and Compose byte-identical', { skip: !bytes }, () => {
  const next = parse(reliefRegionalElisionCapture(bytes, range, { singleCall: true, expandOnly: true }));
  for (const [i, stage] of next.manifest.stages.entries()) {
    if (i === 1) stage.code = stage.code.replace(REGIONAL_HEIGHT_SINGLE_CALL, REGIONAL_HEIGHT_ORIGINAL);
    else assert.deepEqual(stage, meta.manifest.stages[i]);
  }
  assert.deepEqual(next, meta);
});

const validator = 'C:/Users/f-sai/dev/gl/.air-agents/native-source-cargo-target-20261017/debug/wgsl-validate.exe';
for (const singleCall of [false, true]) test(`Naga accepts three changed stages, singleCall=${singleCall}`, { skip: !bytes || !existsSync(validator) }, () => {
  for (const stage of meta.manifest.stages.slice(1, 4)) {
    const result = spawnSync(validator, [], { input: reliefRegionalElisionSource(stage.code, range, { singleCall }), encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(result.error); assert.equal(result.status, 0, result.stdout + result.stderr);
  }
});
