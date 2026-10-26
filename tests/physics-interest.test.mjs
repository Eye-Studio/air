import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const context = vm.createContext({ window: {} });
vm.runInContext(readFileSync(new URL('../engine/world/physics-interest.js', import.meta.url), 'utf8'), context);
const { select } = context.window.EnginePhysicsInterest;
const v = (x = 0, y = 0, z = 0) => ({ x, y, z });
const sphere = (x, radius = 1) => ({ pos: v(x), radius });
const box = (x, half = v(3, 4, 0)) => ({ type: 'box', center: v(x), half });
const options = (patch = {}) => ({ focus: v(), bodyCenter: v(),
  spheres: [sphere(1000)], sceneObjects: [], enterRadius: 10, exitRadius: 20, ...patch });
const plain = result => JSON.parse(JSON.stringify(result));
const expect = (input, sphereIndices, objectIndices = []) =>
  assert.deepEqual(plain(select(input)), { sphereIndices, objectIndices });

test('inclusive surface boundaries, interior points, and conservative box bounds', () => {
  expect(options({ spheres: [sphere(1000), sphere(11), sphere(11.000001), sphere(0, 100)],
    sceneObjects: [box(15), box(15.000001), box(0)] }), [0, 1, 3], [0, 2]);
});

test('hysteresis enters, retains at exit, leaves beyond exit, and reenters', () => {
  for (const kind of ['sphere', 'box']) {
    const input = options({ spheres: [sphere(1000), sphere(11)], sceneObjects: [box(15)] });
    let previous = select(input);
    const move = distance => {
      if (kind === 'sphere') input.spheres[1].pos.x = distance + 1;
      else input.sceneObjects[0].center.x = distance + 5;
    };
    const key = kind === 'sphere' ? 'sphereIndices' : 'objectIndices';
    const id = kind === 'sphere' ? 1 : 0;
    for (const [distance, included] of [[15, true], [20, true], [20.000001, false],
      [15, false], [10, true]]) {
      move(distance);
      previous = select({ ...input, previous });
      assert.equal(previous[key].includes(id), included, `${kind} distance ${distance}`);
    }
  }
});

test('uses Euclidean chord distance including antipodes and nonradial offsets', () => {
  expect(options({ focus: v(100), spheres: [sphere(-100), sphere(-100), sphere(100, 0),
    { pos: v(100, 6, 8), radius: 0 }, { pos: v(100, 6, 8.001), radius: 0 }],
  sceneObjects: [box(-100), box(100)] }), [0, 2, 3], [1]);
});

test('1e12 translation preserves representable offsets; bodyCenter never adds cancellation', () => {
  const input = options({ spheres: [sphere(1000), sphere(11), sphere(11.000244140625)],
    sceneObjects: [box(15), box(15.000244140625)] });
  const baseline = plain(select(input));
  const offset = v(1e12, -1e12, 1e12);
  const translate = p => v(p.x + offset.x, p.y + offset.y, p.z + offset.z);
  const translated = { ...input, focus: translate(input.focus), bodyCenter: offset,
    spheres: input.spheres.map(s => ({ ...s, pos: translate(s.pos) })),
    sceneObjects: input.sceneObjects.map(o => ({ ...o, center: translate(o.center) })) };
  assert.deepEqual(plain(select(translated)), baseline);
  expect(options({ bodyCenter: v(1e12, -1e12, 1e12),
    spheres: [sphere(1000), sphere(11.000001)] }), [0]);
});

test('keeps sorted original slots, skips non-boxes, and always includes custom player', () => {
  expect(options({ playerIndex: 3, spheres: [sphere(500), sphere(1), sphere(500), sphere(500)],
    sceneObjects: [{ type: 'light' }, box(500), box(1), { type: 'mesh' }, box(1)],
    previous: { sphereIndices: [3, 1], objectIndices: [4, 2] } }), [1, 3], [2, 4]);
});

test('rejects malformed options, vectors, intervals, indices, and primitive bounds', () => {
  const bad = [undefined, null, {}, options({ focus: null }), options({ bodyCenter: v(NaN) }),
    ...[NaN, Infinity, '10', 0, -1].map(enterRadius => options({ enterRadius })),
    ...[NaN, Infinity, '20', 9].map(exitRadius => options({ exitRadius })),
    options({ focus: v(0, Infinity) }), options({ spheres: [] }), options({ spheres: {} }),
    options({ sceneObjects: null }), options({ playerIndex: 1 }), options({ playerIndex: 0.5 }),
    options({ spheres: [null] }), options({ spheres: [sphere(0, -1)] }),
    options({ spheres: [sphere(0, NaN)] }), options({ spheres: [{ pos: v(), radius: '1' }] }),
    options({ spheres: [{ pos: { x: 0, y: 0 }, radius: 1 }] }),
    options({ sceneObjects: [null] }), options({ sceneObjects: [box(0, v(-1))] }),
    options({ sceneObjects: [box(0, v(Infinity))] }),
    options({ sceneObjects: [box(0, v(1.7e308, 1.7e308, 1.7e308))] }),
    options({ sceneObjects: [{ type: 'box', center: v() }] }), options({ previous: null }),
    options({ previous: {} })];
  for (const sphereIndices of [[-1], [1], [0.5], ['0'], [NaN], [0, 0], null]) {
    bad.push(options({ previous: { sphereIndices, objectIndices: [] } }));
  }
  for (const objectIndices of [[-1], [1], [0.5], [0, 0], null]) {
    bad.push(options({ sceneObjects: [box(0)], previous: { sphereIndices: [], objectIndices } }));
  }
  bad.push(options({ sceneObjects: [{ type: 'light' }],
    previous: { sphereIndices: [], objectIndices: [0] } }));
  for (const input of bad) assert.throws(() => select(input), /Physics interest/);
});

test('does not mutate frozen inputs; returns deeply frozen independent selections', () => {
  function freeze(value) {
    if (value && typeof value === 'object') {
      Object.values(value).forEach(freeze);
      Object.freeze(value);
    }
    return value;
  }
  const input = freeze(options({ spheres: [sphere(1000), sphere(12)], sceneObjects: [box(16)],
    previous: { sphereIndices: [1, 0], objectIndices: [0] } }));
  const before = JSON.stringify(input);
  const result = select(input);
  assert.equal(JSON.stringify(input), before);
  for (const value of [result, result.sphereIndices, result.objectIndices]) assert.ok(Object.isFrozen(value));
  assert.throws(() => result.sphereIndices.push(9), { name: 'TypeError' });
  assert.throws(() => { result.objectIndices[0] = 9; }, TypeError);
  assert.notEqual(result.sphereIndices, input.previous.sphereIndices);
  assert.notEqual(result.sphereIndices, select(input).sphereIndices);
});

test('equal enter/exit radii and zero primitive bounds are supported', () => {
  expect(options({ exitRadius: 10, spheres: [sphere(500, 0), sphere(10, 0)],
    sceneObjects: [box(10, v())] }), [0, 1], [0]);
});
