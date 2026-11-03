import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { buildPointParentReuseProbe } from '../tools/point-parent-reuse-source.mjs';

const runtime = readFileSync(new URL('./point-parent-elision-gpu.mjs', import.meta.url), 'utf8');
const start = runtime.indexOf('    let hits = 0,'), end = runtime.indexOf('    }\n    if (timestampCost)', start);
assert.ok(start >= 0 && end > start);
const validate = new Function('bits', 'const floats=new Float32Array(bits.buffer);'
  + 'const reuse=true,stride=24,count=bits.length/24,site="fixture",metadata={sha256:"fixture"},reports=[];'
  + runtime.slice(start, end) + ';return reports[0];');

function packet() {
  const bits = new Uint32Array(72), floats = new Float32Array(bits.buffer);
  for (let i = 0; i < 3; i++) {
    const at = i * 24, weight = [1, .5, 0][i];
    floats[at] = floats[at + 1] = i === 1 ? -1 : 10;
    floats[at + 4] = floats[at + 5] = 20;
    bits[at + 2] = 3; bits[at + 3] = i === 1 ? 2 : 3;
    bits[at + 6] = bits[at + 7] = Number(weight !== 1);
    floats[at + 8] = weight;
    bits[at + 9] = 0x50525531; bits[at + 10] = i; bits[at + 11] = 1;
    floats.set([20, 1, 1e30, 0], at + 12);
    floats.set([20, 1, 1e30, 0], at + 16);
    bits[at + 20] = 2; bits[at + 21] = i === 1 ? 1 : 2;
    bits[at + 22] = 0x54524331; bits[at + 23] = i;
  }
  return bits;
}

test('runtime validates exact trace tuple, root and direct-field pairs with independently completed counters', () => {
  const report = validate(packet());
  assert.equal(report.savedParentEvaluations, 1);
  assert.equal(report.directTraceReuseWitnesses, 1);
  assert.equal(report.directTraceOriginalParents, 6);
  assert.equal(report.directTraceCandidateParents, 5);
});

test('runtime rejects independently poisoned or corrupted paired trace data', () => {
  for (let word = 0; word < 72; word++) {
    const bits = packet(); bits[word] = 0x7fc00001;
    assert.throws(() => validate(bits), `poison ${word}`);
  }
  for (const word of [1, 5, 12, 13, 14, 15, 16, 17, 18, 19, 22, 23]) {
    const bits = packet(); bits[word] ^= 1;
    assert.throws(() => validate(bits), `corruption ${word}`);
  }
});

test('numeric equality without saved calls remains an explicit no-benefit observation', () => {
  const bits = packet();
  for (let i = 0; i < 3; i++) { bits[i * 24 + 3] = 3; bits[i * 24 + 21] = 2; }
  const report = validate(bits);
  assert.equal(report.savedParentEvaluations, 0);
  assert.equal(report.directTraceReuseWitnesses, 0);
});

test('actual paired reuse kernel validates through Naga', { skip: !process.env.AIR_WGSL_VALIDATOR }, async () => {
  for (const costArm of [null, 'original', 'candidate']) {
    const probe = await buildPointParentReuseProbe({ costArm });
    const result = spawnSync(process.env.AIR_WGSL_VALIDATOR, [], {
      input: probe, encoding: 'utf8', windowsHide: true, timeout: 30000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, costArm + ': ' + result.stdout + result.stderr);
    if (costArm) {
      assert.ok(!probe.includes('parentCalls'), 'never time the instrumented candidate');
      assert.ok(!probe.includes('candidate_intersect'), 'one arm per cost module');
      assert.match(probe, /repeat<32u/);
      assert.match(probe, /gid.x \^ 0x50524331u/);
    }
  }
});
