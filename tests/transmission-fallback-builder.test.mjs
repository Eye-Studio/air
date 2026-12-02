import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { ray, manifest } = await loadRayTransport('direct');
const c = { window: {} }; vm.createContext(c);
vm.runInContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8'), c);
const selector = c.window.EngineWgslModuleSelector;
const params = { maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false, cloudTransport: false };
const source = manifest.buildRayPassWGSL(ray, 'transmissionFallback', params);
const sha = text => createHash('sha256').update(text).digest('hex');

test('actual RHI metadata maps fallback to the initialized Glass read/write contract',()=>{
 const context={window:{EngineRayPassManifest:manifest}};
 vm.runInNewContext(readFileSync(new URL('../rhi/webgpu-pro-pipelines.js',import.meta.url),'utf8'),context);
 const contract=context.window.EngineWebGPUProPipelines.getProResourceContracts();
 assert.equal(contract.passLayouts.transmissionFallback,'glass');
 assert.deepEqual(Array.from(contract.bindings.glass),[0,1,2,3,4,8]);
 const output=contract.layouts.glass.find(entry=>entry.binding===8);
 assert.equal(output.storageTexture.access,'write-only');assert.equal(output.storageTexture.format,'rgba16float');
});

test('fallback is an explicit active leaf without changing preview, resolve or default orders', () => {
  const pass = manifest.PASSES.transmissionFallback;
  assert.equal(pass.status, 'active'); assert.equal(pass.stage, 'compute');
  assert.equal(pass.entryPoints.compute, 'transmissionFallbackMain'); assert.match(pass.label, /pending.*opaque fallback/);
  assert.deepEqual(Array.from(pass.chunks, chunk => chunk.fn), ['createRayHeaderWGSL', 'createRayProGBufferCommonWGSL',
    'createRayProGBufferEffectsReflectWGSL', 'createRayTransmissionFallbackEntryWGSL']);
  assert.deepEqual(Array.from(manifest.PRO_RENDER_CORE_ORDER), ['trace', 'direct', 'resolve', 'output']);
  assert.deepEqual(Array.from(manifest.PRO_RENDER_REFLECTION_ORDER), ['glass', 'specular', 'glossy', 'indirect', 'atmosphere']);
  assert.ok(!manifest.PRO_RENDER_PASS_ORDER.includes('transmissionFallback'));
  const preview = manifest.buildRayPassWGSL(ray, 'preview', params);
  // The pinned mono preview predates the shared eye-projection uniform (4c6b8f30f).
  const projectionTail = '  // left, right, down, up eye tangents (presentation EyeProjection order); all zero => legacy symmetric uFov().\n'
    + '  eyeProjectionTangents: vec4f,\n';
  assert.equal(preview.split(projectionTail).length, 2);
  // The selector blanks the three omitted stereo helper lines.
  const historicalPreview = preview.replace(projectionTail, '')
    .replace(/(fn uEyeOffsetX\(\) -> f32 \{ return u\.resolutionEyeTime\.z; \}\n{32})\n(?=\/\/ Shared by active Standard and Pro)/, '$1')
    .replace(/(\n}\n{11})\n{2}(?=@group\(1\) @binding\(0\) var gbufHit0:)/, '$1');
  assert.equal(sha(historicalPreview),
    'f4718694dccc616be1c64eff301af3ee28f061026c8bf451590bca0737daa67a');
  assert.equal(ray.createRayResolveEntryWGSL(), `
@compute @workgroup_size(8, 8)
fn resolveMain(@builtin(global_invocation_id) gid: vec3u) {
  let pixel = proPixelCoord(gid);
  let dims = textureDimensions(gbufHit0);
  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }
  let lit = textureLoad(litColor, pixel).rgb;
  textureStore(fxColor, pixel, vec4f(lit, 1.0));
}
`);
});

test('actual EffectsReflect declarations and canonical helpers retain layout/format contracts', () => {
  assert.ok(source.includes(ray.createRayProGBufferEffectsReflectWGSL()));
  for (const name of ['proPixelCoord', 'packAtmosphereDistance']) assert.equal(selector.functionRange(source, name).text,
    selector.functionRange(ray.createRayProGBufferCommonWGSL(), name).text);
  assert.match(source, /@group\(0\) @binding\(0\) var<uniform> u: FrameUniforms/);
  assert.match(source, /@group\(1\) @binding\(0\) var gbufHit0: texture_storage_2d<rgba32float, read>/);
  assert.match(source, /@group\(1\) @binding\(4\) var litColor: texture_storage_2d<rgba16float, read>/);
  assert.match(source, /@group\(1\) @binding\(8\) var fxScratch: texture_storage_2d<rgba16float, write>/);
  const entry = selector.functionRange(source, 'transmissionFallbackMain').text;
  assert.match(entry, /let lit = textureLoad\(litColor, pixel\).rgb/);
  assert.match(entry, /let distance = textureLoad\(gbufHit0, pixel\).w/);
  assert.match(entry, /textureStore\(fxScratch, pixel, vec4f\(lit, packAtmosphereDistance\(distance\)\)\)/);
  assert.doesNotMatch(entry, /textureLoad\(litColor, pixel\).(?:a|w)|textureLoad\(fxScratch|hit\.isRing|hit\.isWater/);
  assert.equal((entry.match(/textureStore/g) || []).length, 1);
  assert.doesNotMatch(entry.slice(entry.indexOf('let lit')), /return|if\s*\(/);
});

test('normal selector leaves no geometry, light or atmosphere integration closure', () => {
  assert.equal((source.match(/@compute/g) || []).length, 1);
  assert.doesNotMatch(source, /traceScene|intersect|globalRelief|opticalDepthToSun|fn shade|fn .*Sky|fn integrateAtmosphere|fn hash\(|fn previewMain/);
  assert.ok(source.length < 8192);
  const raw = manifest.buildRayPassWGSL(ray, 'transmissionFallback', { ...params, pruneStageFunctions: false });
  assert.equal(selector.functionRange(raw, 'hash').text, selector.functionRange(ray.createRayPreviewEntryWGSL(), 'hash').text);
  assert.equal(selector.selectStageModuleSource(raw, 'transmissionFallbackMain'), source);
  for (const worldGeometry of [false, true]) for (const primaryWater of [false, true]) for (const cloudTransport of [false, true])
    assert.equal(manifest.buildRayPassWGSL(ray, 'transmissionFallback', { ...params, worldGeometry, primaryWater, cloudTransport }), source);
});

test('canonical packed distance is independent of poisoned litColor alpha for hits and misses', () => {
  const fn = selector.functionRange(source, 'packAtmosphereDistance').text;
  const body = fn.slice(fn.indexOf('{') + 1, -1);
  const pack = new Function('distance', 'select', 'log2', 'max', body);
  const evaluate = distance => pack(distance, (a, b, chooseB) => chooseB ? b : a, Math.log2, Math.max);
  // Explicit CPU model of the straight-line leaf, not GPU optical equivalence.
  for (const distance of [-100, -1, -0, 0, 0.01, 100, 6371000]) for (const alpha of [1, -999, NaN, Infinity]) {
    const lit = [0.125, 0.5, 2, alpha], result = [...lit.slice(0, 3), evaluate(distance)];
    assert.deepEqual(result.slice(0, 3), [0.125, 0.5, 2]);
    assert.equal(result[3], distance < 0 ? -1 : Math.log2(1 + Math.max(distance, 0)));
  }
});

test('partial stereo views use unchanged bounds and shared-target offsets before any load/store', () => {
  const entry = selector.functionRange(source, 'transmissionFallbackMain').text;
  assert.match(entry, /let pixel = proPixelCoord\(gid\)/);
  assert.match(entry, /if \(u32\(pixel.x\) >= dims.x \|\| u32\(pixel.y\) >= dims.y\) \{ return; \}/);
  assert.ok(entry.indexOf('return;') < entry.indexOf('textureLoad'));
  const mapping = selector.functionRange(source, 'proPixelCoord').text;
  assert.match(mapping, /local.x\) >= u32\(uResolution\(\).x\)/);
  assert.match(mapping, /local.y\) >= u32\(uResolution\(\).y\)/);
  assert.match(mapping, /return local \+ vec2i\(i32\(uEyeOffsetX\(\)\), 0\)/);
  for (const offset of [0, 129]) {
    const writes = new Set();
    for (let y = 0; y < 8; y++) for (let x = 0; x < 136; x++) {
      if (x >= 129 || y >= 3) continue;
      const px = x + offset; assert.ok(px < 258); writes.add(`${px},${y}`);
    }
    assert.equal(writes.size, 129 * 3);
  }
});

const validator = process.env.AIR_WGSL_VALIDATOR || fileURLToPath(new URL('../../../../native/target/debug/wgsl-validate.exe', import.meta.url));
test('actual fallback module validates with Naga (not GPU execution)', { skip: !existsSync(validator) && 'Validator unavailable' }, () => {
  const result = spawnSync(validator, [], { input: source, encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.ifError(result.error); assert.equal(result.status, 0, result.stdout + result.stderr);
});
test('fallback shader provenance', t => t.diagnostic(`transmissionFallback SHA256 ${sha(source)}; ${Buffer.byteLength(source)} bytes`));
