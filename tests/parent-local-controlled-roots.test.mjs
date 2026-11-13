import test from 'node:test';
import assert from 'node:assert/strict';
import { checkControlledParentRoots, CONTROLLED_ROOT_STRIDE } from '../tools/parent-local-controlled-roots.mjs';

function fixture() {
  const roles = ['fine-interior', 'fine-interior', 'fine-blend', 'fine-blend', 'point-support-entry', 'point-support-entry'];
  const cases = ['captured', ...roles].map((role, i) => ({ name: `row${i}`, recordIndex: i,
    pixel: [16, 10], ordinal: i, minT: .01, maxT: 1000,
    ...(i ? { constructedControl: true, controlRole: role } : {}) }));
  const bytes = Buffer.alloc(cases.length * CONTROLLED_ROOT_STRIDE);
  cases.forEach((c, i) => {
    const at = i * CONTROLLED_ROOT_STRIDE, kind = i ? 6 : 8;
    [i ? 100 : -1, i ? 100 : -1, i ? .01 : 0, i ? .01 : 0, i ? .05 : 0, i ? .05 : 0, 0, 1]
      .forEach((v, k) => bytes.writeFloatLE(v, at + k * 4));
    [kind, kind, c.recordIndex, 0x52544f4b, i, ...c.pixel, c.ordinal]
      .forEach((v, k) => bytes.writeUInt32LE(v, at + 32 + k * 4));
    [100, .1, 100, .1].forEach((v, k) => bytes.writeFloatLE(v, at + 64 + k * 4));
    [2, 2, 0, 0, 0, 0, 0, 1, 1, 1, 0, 1].forEach((v, k) => bytes.writeUInt32LE(v, at + 80 + k * 4));
    bytes.writeUInt32LE(1, at + 92);
    const w = c.controlRole === 'fine-blend' ? .5 : 1;
    [3, -3, 0, 1, w, 1, w, 1].forEach((v, k) => bytes.writeFloatLE(v, at + 128 + k * 4));
  });
  return { fixture: { cases, referenceStepLimit: 32768 }, bytes };
}

test('all three hit-control roles need actual endpoint signs, roots and domain observations', () => {
  const f = fixture();
  assert.equal(checkControlledParentRoots(f.fixture, f.bytes).passed, true);
  for (const [row, word, value] of [[1, 32, -1], [1, 33, 1], [1, 36, .5], [3, 36, 1],
    [3, 37, 0], [3, 39, 0], [5, 34, .5], [5, 35, 0]]) {
    const bad = Buffer.from(f.bytes); bad.writeFloatLE(value, row * CONTROLLED_ROOT_STRIDE + word * 4);
    assert.equal(checkControlledParentRoots(f.fixture, bad).passed, false);
  }
});

test('corrupt control records cannot turn invalid observations into acceptance', () => {
  const f = fixture();
  const bad = Buffer.from(f.bytes); bad.writeFloatLE(NaN, CONTROLLED_ROOT_STRIDE + 128);
  assert.throws(() => checkControlledParentRoots(f.fixture, bad));
  assert.throws(() => checkControlledParentRoots(f.fixture, f.bytes.subarray(4)));
  f.fixture.cases[1].controlRole = 'unknown';
  assert.throws(() => checkControlledParentRoots(f.fixture, f.bytes));
});

test('successful roots without actual parent-local admissions do not qualify coverage', () => {
  const f = fixture();
  f.bytes.writeUInt32LE(0, CONTROLLED_ROOT_STRIDE + 92);
  const result = checkControlledParentRoots(f.fixture, f.bytes);
  assert.equal(result.passed, false);
  assert.equal(result.controls[0].coverage, false);
  f.bytes.writeUInt32LE(3, CONTROLLED_ROOT_STRIDE + 92);
  assert.throws(() => checkControlledParentRoots(f.fixture, f.bytes), /exceed trace calls/);
  f.bytes.writeUInt32LE(2, CONTROLLED_ROOT_STRIDE + 92);
  f.bytes.writeUInt32LE(1, CONTROLLED_ROOT_STRIDE + 88);
  assert.throws(() => checkControlledParentRoots(f.fixture, f.bytes), /mutually exclusive/);
});
