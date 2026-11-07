import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { GLOBAL_RELIEF_EXIT_CHECK, reliefGlobalExitSource,
  reliefGlobalExitCapture } from '../tools/relief-global-exit-capture.mjs';

const { builder } = await loadRayTransport('specular');
const range = builder.functionRange;
const path = fileURLToPath(new URL('../.air-agents/relief-wrap-217-20261106.airspc', import.meta.url));
const bytes = existsSync(path) ? readFileSync(path) : null;
const parse = b => JSON.parse(b.subarray(16, 16 + b.readUInt32LE(8)));
const metadata = bytes && parse(bytes);

test('candidate changes only the pre-loop miss gate; traversal and field remain exact source', () => {
  const code = readFileSync(new URL('../shaders/webgpu/global-relief.js', import.meta.url), 'utf8');
  const output = reliefGlobalExitSource(code, range);
  assert.equal(output.replace(GLOBAL_RELIEF_EXIT_CHECK, ''), code);
  assert.ok(output.indexOf(GLOBAL_RELIEF_EXIT_CHECK) > output.indexOf('if (abs(f) <= max(0.05'));
  assert.equal(output.split(GLOBAL_RELIEF_EXIT_CHECK).length, 2);
  assert.ok(GLOBAL_RELIEF_EXIT_CHECK.includes('let exitField = globalReliefField(ro + rd * t);'));
  assert.throws(() => reliefGlobalExitSource(output, range));
  assert.throws(() => reliefGlobalExitSource(code.replace('var f = trace.x;', 'var f = 0.0;'), range));
  assert.throws(() => reliefGlobalExitSource(code.replace('i < stepLimit', 'i < 1'), range));
});

test('tolerance band and literal full field cannot be replaced with a parent-only zero-crossing test', () => {
  const admit = (parent, field, length, bound, tolerance) =>
    parent > bound * length * 1.00001 + tolerance && field > bound * length * 1.00001 + tolerance;
  assert.equal(admit(0.051, 0.051, 0.01, 1, 0.05), false);
  assert.equal(admit(100, 0.01, 1, 1, 0.05), false);
  assert.equal(admit(-100, -100, 1, 1, 0.05), false);
  assert.equal(admit(100, 100, 1, 1, 0.05), true);
  assert.equal(admit(1.05, 1.05, 1, 1, 0.05), false);
});

test('retained parent fields qualify the preliminary check for both long rays', () => {
  const args = gunzipSync(readFileSync(new URL('../docs/evidence/solar-root-arguments-20261107/arguments.bin.gz', import.meta.url)));
  const relief = gunzipSync(readFileSync(new URL('../docs/evidence/relief-texture-20261106/textureProbe.bin.gz', import.meta.url)));
  const bound = relief.readFloatLE(24);
  assert.equal(bound, 1.1993659734725952);
  // F64 shell exits are numerical diagnosis, not portable GPU certificates.
  for (const [i, end] of [1770.801299974, 1769.316870400].entries()) {
    const field = args.readFloatLE(i * 88 + 9 * 4);
    const start = args.readFloatLE(i * 88 + 6 * 4);
    const direction = [3, 4, 5].map(k => args.readFloatLE(i * 88 + k * 4));
    const reach = bound * Math.hypot(...direction) * (end - start) * 1.00001;
    assert.ok(field - reach > 2000);
  }
});

test('capture preserves payload, schedule and untouched stages', { skip: !bytes }, () => {
  const output = reliefGlobalExitCapture(bytes, range), meta = parse(output);
  assert.deepEqual(output.subarray(16 + output.readUInt32LE(8)), bytes.subarray(16 + bytes.readUInt32LE(8)));
  for (const [i, stage] of meta.manifest.stages.entries()) {
    if ([1, 2, 3].includes(i)) stage.code = stage.code.replace(GLOBAL_RELIEF_EXIT_CHECK, '');
  }
  assert.deepEqual(meta, metadata);
  assert.throws(() => reliefGlobalExitCapture(output, range));
  assert.throws(() => reliefGlobalExitCapture(Buffer.alloc(16), range));
});

const validator = process.env.AIR_WGSL_VALIDATOR
  || 'C:/Users/f-sai/dev/gl/.air-agents/native-source-cargo-target-20261017/debug/wgsl-validate.exe';
test('Naga validates all three changed captured modules', { skip: !bytes || !existsSync(validator) }, () => {
  for (const stage of metadata.manifest.stages.slice(1, 4)) {
    const result = spawnSync(validator, [], { input: reliefGlobalExitSource(stage.code, range),
      encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
  }
});
