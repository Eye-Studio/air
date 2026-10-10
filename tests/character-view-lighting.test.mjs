import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const context = { window: {} };
vm.createContext(context);
for (const file of ['engine/character/math.js', 'engine/game/motion-history.js']) {
  vm.runInContext(readFileSync(new URL('../' + file, import.meta.url), 'utf8'), context);
}
const { characterLightingForView, createMat4Identity } = context.window.EngineCharacterMath;
const { createCharacterViewMotion } = context.window.EngineMotionHistory;

test('lamp-to-surface vectors use the actual eye-relative pose for mono/stereo views', () => {
  const model = new Float32Array(16);
  createMat4Identity(model);
  model[12] = 3; model[13] = 1; model[14] = 4;
  const motion = createCharacterViewMotion({
    getModelMatrix: () => model,
    getPositions: () => new Float32Array([0, 0, 0]),
    getPrevPositions: () => new Float32Array([0, 0, 0]),
    getNormals: () => null, getUvs: () => null, getIndexCount: () => 0,
    buildViewProj: out => createMat4Identity(out),
  });
  const lighting = { localLights: [{ pos: { x: 5, y: 7, z: 9 }, intensity: 4 }] };
  for (const eye of [
    { x: 0, y: 0, z: 0 }, { x: 0, y: 1.35, z: -6 },
    { x: -0.032, y: 1.35, z: -6 }, { x: 0.032, y: 1.35, z: -6 },
    { x: 128, y: 256, z: -512 },
  ]) {
    const pose = motion.createViewDrawState({ camPos: eye, viewId: String(eye.x) });
    const prepared = characterLightingForView(lighting, eye);
    for (const [axis, offset, expected] of [['x', 12, 2], ['y', 13, 6], ['z', 14, 5]]) {
      const delta = prepared.localLights[0].pos[axis] - pose.modelMatrix[offset];
      assert.ok(Math.abs(delta - expected) < 1e-6, axis + ': ' + delta);
    }
  }
});

test('view light conversion preserves inputs, world-oriented directions and material flags', () => {
  const lighting = {
    sunDir: { x: 1, y: 0, z: 0 }, exposure: .92, materialDebug: 'visor-mask',
    localLights: [null, { pos: { x: 5, y: 7, z: 9 }, color: { r: .8 }, intensity: 4 }],
  };
  const snapshot = structuredClone(lighting);
  const first = characterLightingForView(lighting, { x: 1, y: 2, z: 3 });
  const second = characterLightingForView(lighting, { x: 4, y: 5, z: 6 });
  assert.deepEqual(lighting, snapshot);
  assert.notEqual(first.localLights, second.localLights);
  assert.notEqual(first.localLights[1].pos, lighting.localLights[1].pos);
  assert.equal(first.localLights[0], null);
  assert.equal(first.sunDir, lighting.sunDir);
  assert.equal(first.materialDebug, 'visor-mask');
  assert.equal(first.exposure, .92);
  assert.equal(first.localLights[1].intensity, 4);
  assert.equal(first.localLights[1].color, lighting.localLights[1].color);
  assert.deepEqual(structuredClone(first.localLights[1].pos), { x: 4, y: 5, z: 6 });
  assert.deepEqual(structuredClone(second.localLights[1].pos), { x: 1, y: 2, z: 3 });
});

test('translation commutes with world rebasing and empty lighting avoids allocation', () => {
  const worldLight = { x: 6371005, y: -2000007, z: 9000009 };
  const worldEye = { x: 6371001, y: -2000002, z: 9000003 };
  const origin = { x: 6371000, y: -2000000, z: 9000000 };
  const relative = vector => Object.fromEntries(['x', 'y', 'z'].map(axis => [axis, vector[axis] - origin[axis]]));
  const converted = characterLightingForView({ localLights: [{ pos: relative(worldLight) }] }, relative(worldEye));
  assert.deepEqual(structuredClone(converted.localLights[0].pos), { x: 4, y: -5, z: 6 });
  const empty = { localLights: [] };
  assert.equal(characterLightingForView(empty, worldEye), empty);
  assert.equal(characterLightingForView(null, worldEye), null);
});

test('production per-view producer uses the same camera as the eye-relative mesh', () => {
  const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
  assert.ok(app.includes('lighting: window.EngineCharacterMath.characterLightingForView(lighting, view.camPos)'));
});
