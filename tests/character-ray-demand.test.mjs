import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
const begin = source.indexOf('  let characterDraw = null;');
const end = source.indexOf('  const centers = new Float32Array', begin);
assert.ok(begin > 0 && end > begin);
const block = source.slice(begin, end);

const demandWindow = {};
new Function('window', readFileSync(new URL('../engine/render/reflection-demand.js', import.meta.url), 'utf8'))(demandWindow);

function execute({ rayVisible = false, gpu = false, skin = false, shown = true, perf = false,
  shadows = true, solver = 0, demand = true, lights = 0, packObjects = null,
  scene = 'lab-room', limit = 2 } = {}) {
  const calls = { bvh: 0, gpu: 0, subset: 0, estimate: 0, profile: 0 };
  const bvh = {}, gpuInput = {}, subset = {}, sphere = {}, capsules = {};
  let ticks = 0;
  const normalize3 = v => { const n = Math.hypot(v.x, v.y, v.z); return { x: v.x / n, y: v.y / n, z: v.z / n }; };
  const context = {
    sceneObjects: packObjects, sceneMode: scene, MAX_LINE_LIGHTS: limit,
    characterInRayScene: rayVisible, showCharacterLayer: shown,
    rhi: { backend: 'webgpu', characterGpuRefit: gpu, characterGpuSkinning: skin }, framePerf: perf,
    enableShadows: shadows, renderSolverMode: solver, characterShadowGeometry: false, lineLightOutIndex: lights,
    performance: { now() { assert.ok(perf); return ++ticks; } },
    characterLayer: {
      buildShadowBvh() { calls.bvh++; return bvh; },
      getShadowGpuInput() { calls.gpu++; return gpuInput; },
      getSkinGpuInput() { return {}; },
      getShadowSphere() { return sphere; }, getShadowCapsules() { return capsules; },
      getPhysicsProfile() { calls.profile++; return { height: 1.78 }; },
      buildRayMesh() { calls.subset++; return subset; },
    },
    window: { EngineReflectionDemand: demand ? demandWindow.EngineReflectionDemand : undefined,
      EngineSceneLabRoom: { RENDER_DIST: 100 }, EngineRing: { LOCAL_PROP_RENDER_DIST: 10 },
      EngineCharacterRayLod: { estimateScreenPixels() { calls.estimate++; return 200; } } },
    player: { pos: { x: 10, y: 0, z: 0 }, radius: .5 }, renderOrigin: { x: 0, y: 0, z: 0 },
    playerUp: { x: 0, y: 1, z: 0 }, playerCtrl: { facingForward: { x: 0, y: 0, z: 1 } },
    effectiveFov: 55, renderHeight: 720,
    renderBasis: { forward: { x: 0, y: 0, z: 1 }, right: { x: 1, y: 0, z: 0 } },
    normalize3,
    dot3: (a, b) => a.x * b.x + a.y * b.y + a.z * b.z,
    cross3: (a, b) => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x }),
  };
  const packing = packObjects ? source.slice(source.indexOf('  const localPropMaxDist ='), begin) : '';
  const result = vm.runInNewContext(`(() => {${packing}${block}
    return { characterTris, characterShadowBvh, characterShadowGpu, characterShadow,
      characterShadowCapsules, cpuRayMeshMs, cpuShadowBvhMs, cpuShadowGpuInputMs,
      packed: ${packObjects ? '{ count: lineLightOutIndex, p0: Array.from(lineLightP0), p1: Array.from(lineLightP1), meta: Array.from(lineLightMeta), colors: Array.from(lineLightColors) }' : 'null'} };
  })()`, context);
  return { result, calls, bvh, gpuInput, subset, sphere, capsules };
}

test('ordinary host keeps ray actor disabled and builds no unused subset or projected-size inputs', () => {
  assert.match(source.slice(begin - 60, begin), /let characterInRayScene = false;/);
  for (const gpu of [false, true]) for (const perf of [false, true]) {
    const x = execute({ gpu, perf });
    assert.deepEqual(x.calls, { bvh: gpu ? 0 : 1, gpu: gpu ? 1 : 0, subset: 0, estimate: 0, profile: 0 });
    assert.equal(x.result.characterTris, null);
    assert.equal(x.result.characterShadowBvh, gpu ? null : x.bvh);
    assert.equal(x.result.characterShadowGpu, gpu ? x.gpuInput : null);
    assert.equal(x.result.characterShadow, x.sphere);
    assert.equal(x.result.characterShadowCapsules, x.capsules);
    assert.equal(x.result.cpuRayMeshMs, 0);
  }
});

test('actual reordered line packing supplies the capped in-range count before producer admission', () => {
  const light = x => ({ type: 'lineLight', p0: { x, y: 1, z: 2 }, p1: { x, y: 3, z: 4 },
    radius: .5, emission: 2, color: { r: .25, g: .5, b: .75 } });
  for (const scene of ['lab-room', 'earth']) {
    const packed = execute({ shadows: false, solver: 1, scene,
      packObjects: [{ type: 'box' }, light(200), light(1), light(2), light(3)] });
    assert.equal(packed.result.packed.count, 2);
    assert.equal(packed.calls.bvh + packed.calls.gpu, 0);
    assert.equal(packed.result.packed.p0.join(','), '1,1,2,2,1,2');
    assert.equal(packed.result.packed.p1.join(','), '1,3,4,2,3,4');
    assert.equal(packed.result.packed.meta.join(','), '0.5,2,0.5,2');
    assert.equal(packed.result.packed.colors.join(','), '0.25,0.5,0.75,0.25,0.5,0.75');
    const empty = execute({ shadows: false, solver: 1, scene, packObjects: [light(200)] });
    assert.equal(empty.result.packed.count, 0);
    assert.equal(empty.calls.bvh, 1);
    const capped = execute({ shadows: false, solver: 1, scene, limit: 0, packObjects: [light(1)] });
    assert.equal(capped.result.packed.count, 0);
    assert.equal(capped.calls.bvh, 1);
  }
});

test('an explicitly ray-visible actor still invokes the original subset builder', () => {
  for (const gpu of [false, true]) {
    const x = execute({ gpu, rayVisible: true, perf: true });
    assert.equal(x.calls.subset, 1);
    assert.equal(x.calls.estimate, 1);
    assert.equal(x.calls.profile, 1);
    assert.equal(x.result.characterTris, x.subset);
    assert.equal(x.result.cpuRayMeshMs, 1);
  }
});

test('hidden actors do not schedule either shadow producer or legacy subset', () => {
  const x = execute({ shown: false, rayVisible: true, perf: true });
  assert.deepEqual(x.calls, { bvh: 0, gpu: 0, subset: 0, estimate: 0, profile: 0 });
  assert.equal(x.result.characterTris, null);
  assert.equal(x.result.characterShadowBvh, null);
  assert.equal(x.result.characterShadowGpu, null);
});

test('disabled ray shadows skip both full producers but retain sphere/capsules and ray subset demand', () => {
  for (const gpu of [false, true]) for (const perf of [false, true]) {
    const x = execute({ gpu, perf, shadows: false, rayVisible: true });
    assert.equal(x.calls.bvh, 0);
    assert.equal(x.calls.gpu, 0);
    assert.equal(x.calls.subset, 1);
    assert.equal(x.result.characterShadowBvh, null);
    assert.equal(x.result.characterShadowGpu, null);
    assert.equal(x.result.characterShadow, x.sphere);
    assert.equal(x.result.characterShadowCapsules, x.capsules);
    if (perf) {
      assert.equal(x.result.cpuShadowBvhMs, 0);
      assert.equal(x.result.cpuShadowGpuInputMs, 0);
    }
  }
});

test('path GI, shared GPU skin dependency and unavailable policy retain exact producers', () => {
  for (const options of [{ solver: 1 }, { demand: false }, { gpu: true, skin: true }]) {
    const x = execute({ shadows: false, ...options });
    assert.equal(x.calls.bvh + x.calls.gpu, 1);
  }
  const restored = execute({ shadows: true });
  assert.equal(restored.calls.bvh, 1);
});

test('packed line-light count removes only the unused path-GI shadow dependency', () => {
  for (const gpu of [false, true]) for (const lights of [1, 2, 16]) {
    const disabled = execute({ gpu, shadows: false, solver: 1, lights, perf: true });
    assert.equal(disabled.calls.bvh + disabled.calls.gpu, 0);
    assert.equal(disabled.result.characterShadowBvh, null);
    assert.equal(disabled.result.characterShadowGpu, null);
    for (const options of [{ shadows: true }, { gpu: true, skin: true }, { demand: false }]) {
      const required = execute({ gpu, shadows: false, solver: 1, lights, ...options });
      assert.equal(required.calls.bvh + required.calls.gpu, 1);
    }
  }
  assert.equal(execute({ shadows: false, solver: 1, lights: 0 }).calls.bvh, 1);
  assert.equal(execute({ shadows: true, solver: 1, lights: 2 }).calls.bvh, 1);
});
