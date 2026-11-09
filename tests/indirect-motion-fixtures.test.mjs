import test from 'node:test';
import assert from 'node:assert/strict';
import { buildIndirectMotionFrames } from '../tools/helpers/indirect-motion-fixtures.mjs';

const sub = (a, b) => a.map((v, i) => v - b[i]);
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const close = (a, b, e = 2e-6) => assert.ok(Math.abs(a - b) <= e, `${a} != ${b}`);
const lanes = (frame, offset) => [...frame.slice(offset, offset + 3)];
const changed = new Set([4, 5, 6, 11, 59, 72, 73, 74, 76, 77, 78, 80, 81, 82, 123]);

function fixture(anchor = [0, 0, 0], {
  camera = [2, 4, -8], target = [2, 4, 4],
} = {}) {
  const radius = 6371000;
  const origin = anchor.map((v, i) => v + (i === 1 ? radius : 0));
  const cameraWorld = origin.map((v, i) => v + camera[i]);
  const targetWorld = origin.map((v, i) => v + target[i]);
  const basis = { forward: [0, 0, 1], right: [1, 0, 0], up: [0, 1, 0] };
  const frame = Float32Array.from({ length: 128 }, (_, i) => i / 128);
  frame[15] = -0;
  frame.set(camera, 4); frame[11] = Math.hypot(...sub(target, camera));
  frame[59] = Math.hypot(...sub(origin, anchor).map((v, i) => v + camera[i])) - radius;
  frame.set(origin, 60); frame.set(basis.forward, 72); frame.set(basis.right, 76); frame.set(basis.up, 80);
  frame[107] = 0; frame[119] = -1; frame[123] = 99;
  return { frame, bodyCenter: [...anchor], metadata: { radius, origin, camera, target, cameraWorld, targetWorld, basis } };
}

test('three owned frozen records preserve baseline and every unrelated frame bit', () => {
  const input = fixture(), before = structuredClone(input);
  const records = buildIndirectMotionFrames(input);
  assert.ok(Object.isFrozen(records));
  assert.equal(records.length, 3);
  assert.equal(new Set(records.map(r => r.name)).size, 3);
  for (const [index, record] of records.entries()) {
    assert.ok(Object.isFrozen(record) && Object.isFrozen(record.renderOrigin));
    assert.ok(Array.isArray(record.renderOrigin));
    assert.deepEqual(record.renderOrigin, input.metadata.origin);
    assert.ok(record.frame instanceof Float32Array && record.frame.length === 128);
    assert.notEqual(record.frame.buffer, input.frame.buffer);
    assert.equal(record.frame[123], index + 1);
    for (let i = 0; i < 128; i++) {
      if (!changed.has(i) || (index === 0 && i !== 123)) {
        assert.equal(new Uint32Array(record.frame.buffer)[i], new Uint32Array(input.frame.buffer)[i], `frame ${index} lane ${i}`);
      }
    }
  }
  assert.equal(new Set(records.map(r => r.frame.buffer)).size, 3);
  records[1].frame[4] = 100;
  assert.notEqual(records[0].frame[4], 100);
  assert.notEqual(records[2].frame[4], 100);
  assert.deepEqual(input, before);
});

test('metric translations, fixed target, yaw and focus produce distinct views', () => {
  const input = fixture(), records = buildIndirectMotionFrames(input);
  const [a, b, c] = records.map(r => r.frame);
  const bCamera = lanes(b, 4), cCamera = lanes(c, 4), bForward = lanes(b, 72), cForward = lanes(c, 72);
  const lateral = sub(bCamera, lanes(a, 4));
  close(lateral[0], .6); close(lateral[1], .15); close(lateral[2], 0);
  const targetDirection = sub(input.metadata.target, bCamera);
  close(dot(targetDirection, bForward) / Math.hypot(...targetDirection), 1);
  close(b[11], Math.hypot(...targetDirection));
  const advance = sub(cCamera, bCamera);
  close(Math.hypot(...advance), .7);
  close(dot(advance, bForward), .7);
  const angle = Math.acos(Math.max(-1, Math.min(1, dot(bForward, cForward))));
  close(angle, 8 * Math.PI / 180, 2e-5);
  assert.ok(dot(lanes(a, 72), bForward) < .9999);
  close(c[11], b[11] - .7);
  for (const f of [b, c]) {
    const relative = sub(input.metadata.origin, input.bodyCenter).map((v, i) => v + input.metadata.camera[i]);
    const offset = sub(lanes(f, 4), input.metadata.camera);
    close(f[59], Math.fround(Math.hypot(...relative.map((v, i) => v + offset[i])) - input.metadata.radius));
    const axes = [72, 76, 80].map(i => lanes(f, i));
    for (const axis of axes) close(Math.hypot(...axis), 1);
    close(dot(axes[0], axes[1]), 0); close(dot(axes[0], axes[2]), 0); close(dot(axes[1], axes[2]), 0);
  }
});

test('Earth translation and huge F64 origins preserve sub-metre motion and altitude', () => {
  const base = buildIndirectMotionFrames(fixture());
  for (const anchor of [[1e9, -2e9, 3e9], [1e15, -1e15, 1e15]]) {
    const input = fixture(anchor), moved = buildIndirectMotionFrames(input);
    for (let i = 0; i < 3; i++) {
      for (const word of changed) assert.equal(moved[i].frame[word], base[i].frame[word], `frame ${i} word ${word}`);
      assert.deepEqual(moved[i].renderOrigin, input.metadata.origin);
    }
    assert.notEqual(moved[0].renderOrigin[1], input.frame[61]);
    if (anchor[0] === 1e15) {
      const offset = [.6, .15, 0];
      const addFirst = input.metadata.cameraWorld.map((v, i) => v + offset[i]);
      const wrongHeight = Math.fround(Math.hypot(...sub(addFirst, input.bodyCenter)) - input.metadata.radius);
      assert.notEqual(wrongHeight, moved[1].frame[59], 'add-before-subtract must lose the 0.15m motion at this anchor');
    }
  }
});

test('fractional local camera/target survive rounded world metadata at translated F64 origins', () => {
  const locals = { camera: [2.03, 4.02, -8.04], target: [2.03, 4.02, 4.07] };
  const base = buildIndirectMotionFrames(fixture([0, 0, 0], locals));
  for (const anchor of [[1e9, -2e9, 3e9], [1e15, -1e15, 1e15]]) {
    const input = fixture(anchor, locals), before = structuredClone(input);
    const { metadata: m } = input;
    if (anchor[0] === 1e15) {
      assert.notEqual(m.cameraWorld[1] - input.bodyCenter[1],
        (m.origin[1] - input.bodyCenter[1]) + m.camera[1]);
      assert.notEqual(Math.hypot(...sub(m.targetWorld, m.cameraWorld)),
        Math.hypot(...sub(m.target, m.camera)));
    }
    const moved = buildIndirectMotionFrames(input);
    for (let i = 0; i < 3; i++) {
      for (const word of changed) assert.equal(moved[i].frame[word], base[i].frame[word], `fractional frame ${i} word ${word}`);
      assert.deepEqual(moved[i].renderOrigin, m.origin);
    }
    assert.deepEqual(input, before);
  }
});

test('both unit-Y signs are retained and input serial is normalized', () => {
  for (const sign of [-1, 1]) {
    const input = fixture(); input.frame[119] = sign; input.frame[123] = 0;
    input.bodyCenter = new Float64Array(input.bodyCenter);
    const records = buildIndirectMotionFrames(input);
    assert.deepEqual(records.map(r => r.frame[123]), [1, 2, 3]);
    assert.ok(records.every(r => r.frame[119] === sign && r.frame[107] === 0));
  }
});

test('invalid packets, sparse/nonfinite metadata, basis and degenerate views reject', () => {
  const changes = [
    x => { x.frame = new Float64Array(128); }, x => { x.frame = new Float32Array(127); },
    x => { x.frame[10] = NaN; }, x => { x.frame[119] = 0; }, x => { x.frame[107] = 1; },
    x => { x.frame[123] = -1; }, x => { x.frame[123] = .5; }, x => { x.frame[123] = 0x1000000; },
    x => { x.metadata.radius = Infinity; }, x => { x.metadata.radius = 0; },
    x => { delete x.metadata.origin[1]; }, x => { x.bodyCenter[0] = NaN; },
    x => { x.metadata.cameraWorld[0] = Infinity; }, x => { x.metadata.camera[0] += 1; },
    x => { x.metadata.basis.right = [0, 0, 1]; }, x => { x.metadata.basis.up = [0, -1, 0]; },
    x => { delete x.metadata.basis.forward[1]; }, x => { x.metadata.basis.forward[0] = NaN; },
    x => { x.frame[72] = .1; }, x => { x.frame[11] = 0; },
    x => { x.metadata.targetWorld = [...x.metadata.cameraWorld]; x.metadata.target = [...x.metadata.camera]; },
  ];
  assert.throws(() => buildIndirectMotionFrames());
  for (const change of changes) {
    const input = fixture(); change(input);
    assert.throws(() => buildIndirectMotionFrames(input), { name: /TypeError|RangeError/ });
  }
});

// Explicit opt-in only: node tests/indirect-motion-fixtures.test.mjs --actual-base
test('actual primary fixture is compatible (CPU construction only)', {
  skip: !process.argv.includes('--actual-base'),
}, async () => {
  const { buildIndirectPrimaryFrameFixture } = await import('../tools/helpers/indirect-primary-frame-fixture.mjs');
  const actual = await buildIndirectPrimaryFrameFixture();
  const before = actual.frame.slice();
  const records = buildIndirectMotionFrames({ frame: actual.frame, metadata: actual.metadata,
    bodyCenter: actual.scene.metadata.bodyCenter });
  assert.deepEqual(actual.frame, before);
  assert.deepEqual(records[0].frame, actual.frame);
  assert.deepEqual(records.map(r => r.frame[123]), [1, 2, 3]);
  for (const record of records.slice(1)) {
    assert.ok(Math.hypot(...sub(lanes(record.frame, 4), lanes(before, 4))) > .5);
    assert.ok(dot(lanes(record.frame, 72), lanes(before, 72)) < .9999);
    for (let i = 0; i < 128; i++) if (!changed.has(i)) assert.equal(record.frame[i], before[i]);
  }
});
