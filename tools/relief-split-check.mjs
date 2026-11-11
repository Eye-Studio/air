import assert from 'node:assert/strict';

const states = [
  [[4,17,0,0],[4,19,0,0],[4,23,0,0],[4,31,0,0],[4,31,3,0]],
  [[4,19,2,0]],
  [[4,31,3,0]],
];

/** CPU artifact check only. The reference is the trusted 240B/row monolithic
 * actual output; this proves byte/state agreement, not reference correctness,
 * dispatch execution, visibility, or performance. Supports any nonempty count.
 */
export function checkReliefSplit(work, referenceActual) {
  assert.ok(Buffer.isBuffer(work) && Buffer.isBuffer(referenceActual), 'Split and reference must be Buffers');
  assert.ok(work.length > 0 && work.length % 96 === 0, 'Split rows must be nonempty exact 96-byte records');
  assert.ok(referenceActual.length > 0 && referenceActual.length % 240 === 0,
    'Reference rows must be nonempty exact 240-byte records');
  const contexts = work.length / 96;
  assert.equal(referenceActual.length / 240, contexts, 'Split/reference context count mismatch');
  const counts = {contexts, opaque:0, poly:0, unknown:0, stageMaskCounts:{}};
  for (let i = 0; i < contexts; i++) {
    const at = i * 96, reference = i * 240;
    assert.ok(work.subarray(at, at + 80).equals(referenceActual.subarray(reference, reference + 80)),
      `Split bound bytes differ at context ${i}`);
    const policy = work.readUInt32LE(at + 64);
    assert.ok(policy <= 2, `Invalid split policy ${policy} at context ${i}`);
    const state = [80,84,88,92].map(offset => work.readUInt32LE(at + offset));
    assert.ok(states[policy].some(allowed => allowed.every((v,j) => v === state[j])),
      `Invalid split state [${state}] for policy ${policy} at context ${i}`);
    counts[policy === 1 ? 'opaque' : policy === 2 ? 'poly' : 'unknown']++;
    counts.stageMaskCounts[state[1]] = (counts.stageMaskCounts[state[1]] ?? 0) + 1;
  }
  return counts;
}
