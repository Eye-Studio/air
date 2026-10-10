import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../engine/scene.js', import.meta.url), 'utf8');
function load(random) {
  const math = Object.create(Math);
  math.random = random;
  const context = vm.createContext({ window: {}, Math: math });
  vm.runInContext(readFileSync(new URL('../engine/world.js', import.meta.url), 'utf8'), context);
  vm.runInContext(source, context);
  return context.window.EngineScene;
}
const options = {
  maxSpheres: 8, playerIndex: 0,
  bodyCenter: { x: 0, y: 0, z: 0 }, bodyRadius: 6371000,
  normalize3(v) {
    const length = Math.hypot(v.x, v.y, v.z);
    return { x: v.x / length, y: v.y / length, z: v.z / length };
  },
};
const plain = value => JSON.parse(JSON.stringify(value));

test('seed fixes complete Earth/Lake scene data independently of global randomness', () => {
  const first = load(() => { throw Error('seeded scene used global randomness'); });
  const second = load(() => 0.9);
  for (const sceneMode of ['earth', 'lake']) {
    for (const sceneSeed of [0, 0x414952, 0xffffffff]) {
      const config = { ...options, sceneMode, sceneSeed };
      const a = first.createDefaultScene(config);
      const b = second.createDefaultScene(config);
      assert.deepEqual(plain(a.spheres), plain(b.spheres));
      assert.deepEqual(plain(a.sceneObjects), plain(b.sceneObjects));
      assert.deepEqual(plain(a.spheres), plain(first.createDefaultScene(config).spheres));
    }
  }
  const a = first.createDefaultScene({ ...options, sceneSeed: 1 });
  const b = first.createDefaultScene({ ...options, sceneSeed: 2 });
  assert.notDeepEqual(plain(a.spheres), plain(b.spheres));
});

test('ordinary scene remains random and malformed seeds fail before generation', () => {
  let calls = 0;
  const scene = load(() => { calls++; return 0.25; });
  const ordinary = scene.createDefaultScene(options);
  assert.equal(calls, options.maxSpheres * 9);
  assert.equal(ordinary.spheres[1].radius, 0.4 + 0.25 * 0.8);
  assert.equal(ordinary.spheres[1].color.r, 0.1 + 0.25 * 0.9);
  for (const sceneSeed of [-1, 1.5, 0x100000000, NaN, Infinity, null, '123']) {
    const before = calls;
    assert.throws(() => scene.createDefaultScene({ ...options, sceneSeed }), /unsigned 32-bit/);
    assert.equal(calls, before);
  }
});

test('actual Lake factory and browser QA route forward seed to the shared scene', () => {
  const lake = readFileSync(new URL('../engine/game/lake-scene.js', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
  const lakeBegin = lake.indexOf('  function createLakeScene(');
  const lakeEnd = lake.indexOf('    const playerRadius', lakeBegin);
  assert.ok(lakeBegin >= 0 && lakeEnd > lakeBegin);
  assert.match(lake.slice(lakeBegin, lakeEnd), /createDefaultScene\(\{[\s\S]*\bsceneSeed,/);
  const begin = app.indexOf('? window.EngineLakeScene.createLakeScene({');
  const end = app.indexOf('})', begin);
  assert.ok(begin >= 0 && end > begin);
  assert.match(app.slice(begin, end), /sceneSeed: precisionQA \? 0x414952 : undefined/);
});
