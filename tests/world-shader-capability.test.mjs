import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

const root = fileURLToPath(new URL('..', import.meta.url));
const ACCESSOR_LIVE = 'fn uGravityBodyRadius() -> f32 { return u.characterParams.y; }';
const ACCESSOR_OFF = 'fn uGravityBodyRadius() -> f32 { return 0.0; }';

function loadHeaderOnly() {
  const context = { window: { EngineShaderChunks: {} } };
  vm.createContext(context);
  vm.runInContext(readFileSync(resolve(root, 'shaders/webgpu/ray-header.js'), 'utf8'), context);
  return context.window.EngineShaderChunks.webgpuRay.createRayHeaderWGSL;
}

async function loadManifestRay() {
  const context = { window: {} };
  const waterReg = resolve(root, 'shaders/webgpu/water-secondary-registration.mjs');
  if (existsSync(waterReg)) {
    (await import(pathToFileURL(waterReg))).registerWaterSecondaryGeometry(context.window);
  }
  const wet = resolve(root, 'shaders/webgpu/surface-wetness-registration.mjs');
  if (existsSync(wet)) (await import(pathToFileURL(wet))).registerSurfaceWetness(context.window);
  vm.createContext(context);
  vm.runInContext(readFileSync(resolve(root, 'engine/water/wave-model.js'), 'utf8'), context);
  vm.runInContext(readFileSync(resolve(root, 'shaders/webgpu/wgsl-module-selector.js'), 'utf8'), context);
  const directory = resolve(root, 'shaders/webgpu');
  const files = readdirSync(directory).filter((name) => name.startsWith('ray-') && name.endsWith('.js')
    && name !== 'ray-pass-manifest.js').sort();
  files.push('ray-pass-manifest.js');
  for (const file of files) vm.runInContext(readFileSync(resolve(directory, file), 'utf8'), context);
  return {
    ray: context.window.EngineShaderChunks.webgpuRay,
    manifest: context.window.EngineRayPassManifest,
  };
}

function onlyAccessorDiff(live, off) {
  assert.equal(live.includes(ACCESSOR_LIVE), true);
  assert.equal(off.includes(ACCESSOR_OFF), true);
  assert.equal(live.includes(ACCESSOR_OFF), false);
  assert.equal(off.includes(ACCESSOR_LIVE), false);
  assert.equal(off, live.replace(ACCESSOR_LIVE, ACCESSOR_OFF));
}

test('header default equals explicit true; false only changes uGravityBodyRadius', () => {
  const create = loadHeaderOnly();
  const def = create(32);
  const on = create(32, true);
  const off = create(32, false);
  assert.equal(def, on);
  assert.equal(def.includes(ACCESSOR_LIVE), true);
  onlyAccessorDiff(on, off);
  for (const bad of [null, 0, 1, 'false', {}, []]) {
    assert.throws(() => create(32, bad), /worldGeometry must be boolean/);
  }
});

test('manifest forwards worldGeometry through SHARED and resolve header chunks', async () => {
  const { ray, manifest } = await loadManifestRay();
  for (const chunk of [...manifest.SHARED, ...manifest.PASSES.resolve.chunks]) {
    if (chunk.fn === 'createRayHeaderWGSL') {
      assert.equal(JSON.stringify(chunk.args), JSON.stringify(['maxSpheres', 'worldGeometry']));
    }
  }
  const paramsOn = { maxSpheres: 32 };
  const paramsOff = { maxSpheres: 32, worldGeometry: false };
  const paramsTrue = { maxSpheres: 32, worldGeometry: true };
  const monoDefault = manifest.buildRayPassWGSL(ray, 'monolithic', paramsOn);
  const monoTrue = manifest.buildRayPassWGSL(ray, 'monolithic', paramsTrue);
  const monoFalse = manifest.buildRayPassWGSL(ray, 'monolithic', paramsOff);
  assert.equal(monoDefault, monoTrue);
  onlyAccessorDiff(
    ray.createRayHeaderWGSL(32, true),
    ray.createRayHeaderWGSL(32, false),
  );
  assert.equal(monoDefault.includes(ACCESSOR_LIVE), true);
  assert.equal(monoFalse.includes(ACCESSOR_OFF), true);
  assert.equal(monoFalse.includes(ACCESSOR_LIVE), false);
  assert.throws(
    () => manifest.buildRayPassWGSL(ray, 'trace', { maxSpheres: 32, worldGeometry: 1 }),
    /worldGeometry must be boolean/,
  );
});

test('staged builders forward worldGeometry into assembled transport sources', async () => {
  const { ray, manifest } = await loadManifestRay();
  const on = manifest.buildDirectTransportWGSL(ray, { maxSpheres: 32, worldGeometry: true });
  const off = manifest.buildDirectTransportWGSL(ray, { maxSpheres: 32, worldGeometry: false });
  const onText = Object.values(on.files).join('\n');
  const offText = Object.values(off.files).join('\n');
  assert.equal(onText.includes(ACCESSOR_LIVE), true);
  assert.equal(offText.includes(ACCESSOR_OFF), true);
  assert.equal(offText.includes(ACCESSOR_LIVE), false);
  assert.throws(
    () => manifest.buildDirectTransportWGSL(ray, { maxSpheres: 32, worldGeometry: 'true' }),
    /worldGeometry must be boolean/,
  );
});
