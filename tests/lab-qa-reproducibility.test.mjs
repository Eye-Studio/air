import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../engine/scene-lab-room.js', import.meta.url), 'utf8');
function load(random) {
  const math = Object.create(Math);
  math.random = random;
  const context = { window: {}, Math: math };
  vm.createContext(context);
  vm.runInContext(source, context);
  return options => {
    const { localSurfacePoint, ...data } = context.window.EngineSceneLabRoom.createLabRoomScene(options);
    assert.deepEqual(structuredClone(localSurfacePoint(2, 3, 4)), { x: 2, y: 3, z: 4 });
    return structuredClone(data);
  };
}
const config = { maxSpheres: 32, playerIndex: 0, playerCollisionRadius: .36 };

test('seeded lab has identical complete geometry/materials independent of ambient RNG', () => {
  const create = load(() => { throw new Error('Ambient RNG used'); });
  for (const seed of [0, 0x414952, 0xffffffff]) {
    const first = create({ ...config, sceneSeed: seed });
    assert.deepEqual(create({ ...config, sceneSeed: seed }), first);
    assert.ok(first.spheres.every(sphere => Number.isFinite(sphere.radius)));
  }
  const a = create({ ...config, sceneSeed: 1 });
  const b = create({ ...config, sceneSeed: 2 });
  assert.notDeepEqual(a.spheres, b.spheres);
  assert.deepEqual(a.sceneObjects, b.sceneObjects);
});

test('ordinary lab retains original random draws, distributions and player placement', () => {
  let calls = 0;
  const create = load(() => { calls++; return .5; });
  const result = create(config);
  assert.equal(calls, 14 * 9);
  const sphere = result.spheres[1];
  assert.equal(sphere.radius, .22 + .5 * .42);
  assert.deepEqual(sphere.pos, { x: 0, y: sphere.radius, z: 0 });
  assert.deepEqual(sphere.color, { r: .15 + .5 * .85, g: .15 + .5 * .85, b: .15 + .5 * .85 });
  assert.equal(sphere.reflectivity, .5 * .3);
  assert.equal(sphere.roughness, .15 + .5 * .7);
  assert.deepEqual(result.playerSphere.pos, { x: 0, y: .36, z: -20 });
});

test('malformed seed cannot silently wrap or substitute another scenario', () => {
  const create = load(() => .5);
  for (const seed of [null, NaN, Infinity, -1, .5, 0x100000000, '42']) {
    assert.throws(() => create({ ...config, sceneSeed: seed }), /unsigned 32-bit integer/);
  }
});

test('browser QA fixes lab seed and shader time while normal game remains unseeded', () => {
  const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
  assert.match(app, /sceneSeed: precisionQA \? 0x414952 : undefined/);
  assert.match(app, /const time = precisionQA \? 12\.5 : timeMs \* 0\.001;/);
  const freeze=app.match(/if \((precisionQA[^\n]+)\) dt = 0;/)?.[1];
  assert.ok(freeze,'explicit QA simulation freeze exists');
  const frozen=new Function('precisionQA','gpuBurstQA','gpuBurstStopped','gpuBurstPrimarySelection',`return !!(${freeze})`);
  for(const burst of [false,true])for(const stopped of [false,true])for(const primary of [null,{}]){
    assert.equal(frozen(true,burst,stopped,primary),true);
    assert.equal(frozen(false,burst,stopped,primary),burst&&!stopped&&primary!==null);
  }
  assert.match(app, /scene seed 0x414952/);
  assert.match(app, /\['localhost', '127\.0\.0\.1', '\[::1\]'\]\.includes\(location\.hostname\)/);
});
