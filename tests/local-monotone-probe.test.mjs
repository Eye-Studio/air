import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { validateLocalMonotonePacket } from './helpers/local-monotone-validation.mjs';
import { buildLocalMonotoneRootProbe } from '../tools/local-monotone-root-source.mjs';

function packet() {
  const bits = new Uint32Array(24), f = new Float32Array(bits.buffer);
  f[0] = 10; f[1] = 10.03; bits[2] = 10; bits[3] = 5;
  f[4] = .03; f[5] = .0001; f[6] = .03; f[7] = 1;
  bits.set([1, 1, 0x4d4f4e31, 0], 8);
  f[12] = f[13] = -1; f[19] = .5;
  bits.set([0, 0, 0x4d4f4e31, 1], 20);
  return bits;
}
test('local root observer distinguishes root-zero changes from exact canonical fallback', () => {
  const report = validateLocalMonotonePacket(packet(), 'fixture', { sha256: 'fixture' });
  assert.equal(report.accepted, 1);
  assert.equal(report.attempts, 1);
  assert.equal(report.rootWordDifferences, 1);
  assert.equal(report.savedFieldCalls, 5);
});
test('local root observer rejects missing producers, class/residual and unaccepted-root changes', () => {
  for (let word = 0; word < 24; word++) {
    const bits = packet(); bits[word] = 0x7fc00001;
    assert.throws(() => validateLocalMonotonePacket(bits, 'fixture', {}), `poison ${word}`);
  }
  for (const [word, value] of [[0, -1], [1, -1], [5, .1], [13, 2]]) {
    const bits = packet(); new Float32Array(bits.buffer)[word] = value;
    assert.throws(() => validateLocalMonotonePacket(bits, 'fixture', {}), `value ${word}`);
  }
  const bits = packet(); bits[9] = 0;
  assert.throws(() => validateLocalMonotonePacket(bits, 'fixture', {}));
});
test('actual numeric and uninstrumented local-root cost modules validate through Naga',
  { skip: !process.env.AIR_WGSL_VALIDATOR }, async () => {
    for (const costArm of [null, 'original', 'candidate']) {
      const code = await buildLocalMonotoneRootProbe({ costArm });
      const result = spawnSync(process.env.AIR_WGSL_VALIDATOR, [], {
        input: code, encoding: 'utf8', windowsHide: true, timeout: 30000,
      });
      assert.ifError(result.error); assert.equal(result.status, 0, result.stdout + result.stderr);
      if (costArm) assert.doesNotMatch(code, /fieldCalls|rootAttempts|rootAccepts|candidate_intersect/);
      else {
        for (const text of ['fieldCalls++;', 'rootAttempts++;', 'rootAccepts++;', '0x4d4f4e31u']) assert.ok(code.includes(text));
        assert.match(code, /if \(localRoot.x > t && localRoot.x <= localRootEnd\) \{ rootAccepts\+\+; return localRoot.x; \}/);
        assert.doesNotMatch(code, /rootAccepts\+\+; return vec2f/);
      }
    }
  });
