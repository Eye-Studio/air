import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { analyzeSolarScopeCounters, solarReliefScopeCapture } from '../tools/specular-solar-relief-counters.mjs';
const pixel = words => {
  const bytes = Buffer.alloc(8);
  words.forEach((v, i) => bytes.writeUInt16LE(v, i * 2));
  return bytes;
};
test('scope analyzer preserves exact totals and validates a per-pixel independent reference', () => {
  const values = pixel([0x3c00, 0x4000, 0x4400, 0x4800]);
  const reference = pixel([0x4b80, 0, 0x3c00, 0x4b80]);
  const out = analyzeSolarScopeCounters(values, 1, 1, reference);
  assert.deepEqual(out.totals, [1, 2, 4, 8]);
  assert.equal(out.totalSteps, 15);
  assert.equal(out.perPixelReferenceMatched, true);
  assert.equal(analyzeSolarScopeCounters(values, 1, 1).perPixelReferenceMatched, false);
  const wrong = pixel([0x4c00, 0, 0x3c00, 0x4c00]);
  assert.throws(() => analyzeSolarScopeCounters(values, 1, 1, wrong), /scope\/reference step mismatch/);
});
test('scope analyzer rejects overflow sentinels, rounded out-of-bound, nonfinite, fractional and bad extents', () => {
  for (const word of [0xbc00, 0x6801, 0x7c00, 0x7e00, 0x3800]) {
    assert.throws(() => analyzeSolarScopeCounters(pixel([word, 0, 0, 0]), 1, 1), /Invalid or overflowed/);
  }
  for (const args of [[null, 1, 1], [Buffer.alloc(8), 0, 1], [Buffer.alloc(8), 2, 1]]) {
    assert.throws(() => analyzeSolarScopeCounters(...args), /extent/);
  }
  for (const a of [0, 1, 2047, 2048]) for (const b of [0, 1, 2047, 2048]) {
    const packed = Math.fround(a | b << 12);
    assert.equal(packed & 4095, a);
    assert.equal(packed >>> 12, b);
  }
});
const capturePath = process.env.AIR_SOLAR_SCOPE_CAPTURE || 'C:/Users/f-sai/Downloads/ground-specular-frame-217.airspc';
test('scope instrumentation keeps all original inputs and bounds exact publication before packing',
  { skip: !existsSync(capturePath) && 'Retained capture absent' }, async () => {
    const input = readFileSync(capturePath), { builder } = await loadRayTransport('specular');
    const output = solarReliefScopeCapture(input, builder.functionRange);
    const decode = bytes => ({ meta: JSON.parse(bytes.subarray(16, 16 + bytes.readUInt32LE(8))),
      payload: bytes.subarray(16 + bytes.readUInt32LE(8)) });
    const before = decode(input), after = decode(output);
    assert.deepEqual(after.payload, before.payload);
    assert.equal(after.meta.qaDiagnostic.maximumExactStepsPerScope, 2048);
    const solar = after.meta.manifest.stages[3].code;
    assert.ok(solar.includes('if (any(solarScopeSteps > vec4u(2048u)))'));
    assert.ok(solar.includes('solarScope = 1u;\n  let bodyBlockRay'));
    assert.ok(solar.includes('solarScope = 2u;\n    let sunViewOd'));
    assert.ok(solar.includes('solarScope = 3u;\n    let odSun'));
    assert.ok(after.meta.manifest.stages[4].code.includes('diagnostic = vec4f(-1.0)'));
    for (const i of [0, 1, 2]) assert.equal(after.meta.manifest.stages[i].code, before.meta.manifest.stages[i].code);
    assert.throws(() => solarReliefScopeCapture(output, builder.functionRange), /Canonical dry capture required/);
  });
const scopeDir = '.air-agents/specular-solar-scopes-v2-217-20261106';
const referenceDir = '.air-agents/specular-solar-counts-217-20261106';
test('retained two GPU scope images match every original per-pixel step total',
  { skip: !existsSync(scopeDir) || !existsSync(referenceDir) }, () => {
    const scopes = readdirSync(scopeDir).filter(f => f.endsWith('.rgba16float')).sort();
    const refs = readdirSync(referenceDir).filter(f => f.endsWith('.rgba16float')).sort();
    assert.equal(scopes.length, 2); assert.equal(refs.length, 2);
    for (let i = 0; i < 2; i++) {
      const out = analyzeSolarScopeCounters(readFileSync(`${scopeDir}/${scopes[i]}`), 788, 559,
        readFileSync(`${referenceDir}/${refs[i]}`));
      assert.deepEqual(out.totals, [120021, 278567, 81978, 29401]);
      assert.equal(out.totalSteps, 509967);
      assert.equal(out.sha256, 'e65daf04398e170604c1d8f5a15375d6cfe22758b9dc52e8fae8a102ff06bfe8');
      assert.equal(out.perPixelReferenceMatched, true);
    }
  });
