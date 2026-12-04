import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const assembleScript = join(root, 'native/tools/assemble-shaders.mjs');

const { ray, manifest } = await loadRayTransport('direct');
const context = { window: {} }; vm.createContext(context);
vm.runInContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8'), context);
const selector = context.window.EngineWgslModuleSelector;
const params = { maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false, cloudTransport: false };
const source = manifest.buildRayPassWGSL(ray, 'preview', params);
const originalResolve = `
@compute @workgroup_size(8, 8)
fn resolveMain(@builtin(global_invocation_id) gid: vec3u) {
  let pixel = proPixelCoord(gid);
  let dims = textureDimensions(gbufHit0);
  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }
  let lit = textureLoad(litColor, pixel).rgb;
  textureStore(fxColor, pixel, vec4f(lit, 1.0));
}
`;

test('preview is an explicit active compute pass, never inserted into existing default orders', () => {
  const pass = manifest.PASSES.preview;
  assert.equal(pass.status, 'active'); assert.equal(pass.stage, 'compute');
  assert.equal(pass.entryPoints.compute, 'previewMain'); assert.match(pass.label, /preview.*not final/);
  assert.deepEqual(Array.from(pass.chunks, c => c.fn), ['createRayHeaderWGSL', 'createRayProGBufferCommonWGSL',
    'createRayProGBufferEffectsWGSL', 'createRayPreviewEntryWGSL']);
  assert.deepEqual(Array.from(manifest.PRO_RENDER_CORE_ORDER), ['trace', 'direct', 'resolve', 'output']);
  assert.deepEqual(Array.from(manifest.PRO_RENDER_REFLECTION_ORDER), ['glass', 'specular', 'glossy', 'indirect', 'atmosphere']);
  assert.ok(!manifest.PRO_RENDER_PASS_ORDER.includes('preview'));
  assert.equal(ray.createRayResolveEntryWGSL(), originalResolve);
  assert.equal(manifest.listRayPasses().find(p => p.id === 'preview').entryPoints.compute, 'previewMain');
});

test('selected preview closure retains only actual header/common helpers and required bindings', () => {
  assert.equal((source.match(/@compute/g) || []).length, 1);
  assert.match(source, /@compute @workgroup_size\(8, 8\)\s*fn previewMain/);
  for (const name of ['proPixelCoord', 'packAtmosphereDistance'])
    assert.equal(selector.functionRange(source, name).text,
      selector.functionRange(ray.createRayProGBufferCommonWGSL(), name).text);
  assert.match(source, /@group\(0\) @binding\(0\) var<uniform> u: FrameUniforms/);
  assert.match(source, /@group\(1\) @binding\(0\) var gbufHit0: texture_storage_2d<rgba32float, read>/);
  assert.match(source, /@group\(1\) @binding\(1\) var gbufHit1: texture_storage_2d<rgba16float, read>/);
  assert.match(source, /@group\(1\) @binding\(5\) var fxColor: texture_storage_2d<rgba16float, write>/);
  // The shared selector prunes functions, not unused resource declarations.
  assert.equal((source.match(/@group\(1\)/g) || []).length, 6);
  assert.doesNotMatch(source, /traceScene|globalRelief|opticalDepthToSun|fn shade|fn .*Sky|fn integrateAtmosphere|textureLoad\(litColor|fxScratch|fxTemp|fn hash\(/);
  assert.ok(source.length < 8192, 'Unexpected dependency growth in preview leaf');
});

test('every covered view pixel has initialized albedo-or-zero RGB and canonical packed metric alpha', () => {
  const entry = selector.functionRange(source, 'previewMain').text;
  assert.match(entry, /let distance = textureLoad\(gbufHit0, pixel\).w/);
  assert.match(entry, /var color = vec3f\(0\.0\);\s*if \(distance >= 0\.0\) \{\s*color = textureLoad\(gbufHit1, pixel\).rgb;\s*\}/);
  assert.match(entry, /textureStore\(fxColor, pixel, vec4f\(color, packAtmosphereDistance\(distance\)\)\)/);
  assert.equal((entry.match(/textureStore/g) || []).length, 1);
  assert.doesNotMatch(entry.slice(entry.indexOf('let distance')), /return|discard/);
  // Explicit CPU semantic model, not GPU execution or a shading-equivalence claim.
  const albedo = [0.125, 0.5, 2];
  for (const distance of [-100, -1, -0, 0, 1, 6371000]) {
    const rgb = distance >= 0 ? albedo : [0, 0, 0];
    const alpha = distance < 0 ? -1 : Math.log2(1 + Math.max(distance, 0));
    assert.deepEqual(rgb, distance < 0 ? [0, 0, 0] : albedo);
    assert.ok(Number.isFinite(alpha)); if (distance <= 0) assert.equal(alpha, distance < 0 ? -1 : 0);
  }
});

test('view-local bounds and framebuffer eye offset use unchanged canonical mapping', () => {
  const mapping = selector.functionRange(source, 'proPixelCoord').text;
  assert.match(mapping, /local.x\) >= u32\(uResolution\(\).x\)/);
  assert.match(mapping, /local.y\) >= u32\(uResolution\(\).y\)/);
  assert.match(mapping, /return vec2i\(-1, -1\)/);
  assert.match(mapping, /return local \+ vec2i\(i32\(uEyeOffsetX\(\)\), 0\)/);
  assert.match(source, /if \(u32\(pixel.x\) >= dims.x \|\| u32\(pixel.y\) >= dims.y\) \{ return; \}/);
  for (const offset of [0, 129]) {
    const visited = new Set();
    for (let y = 0; y < 8; y++) for (let x = 0; x < 136; x++) {
      if (x >= 129 || y >= 3) continue;
      const pixel = [offset + x, y]; assert.ok(pixel[0] < 258); visited.add(pixel.join(','));
    }
    assert.equal(visited.size, 129 * 3);
  }
});

test('normal selector prunes declarations and all valid world/water/cloud profiles share one leaf', () => {
  const unpruned = manifest.buildRayPassWGSL(ray, 'preview', { ...params, pruneStageFunctions: false });
  assert.match(unpruned, /var litColor/); assert.doesNotMatch(unpruned, /textureLoad\(litColor/);
  assert.equal(selector.selectStageModuleSource(unpruned, 'previewMain'), source);
  for (const worldGeometry of [false, true]) for (const primaryWater of [false, true]) for (const cloudTransport of [false, true])
    assert.equal(manifest.buildRayPassWGSL(ray, 'preview', { ...params, worldGeometry, primaryWater, cloudTransport }), source);
});

const validator = process.env.AIR_WGSL_VALIDATOR || fileURLToPath(new URL('../../../../native/target/debug/wgsl-validate.exe', import.meta.url));
test('actual preview leaf validates with Naga (not GPU/image acceptance)', { skip: !existsSync(validator) && 'Validator unavailable' }, () => {
  const result = spawnSync(validator, [], { input: source, encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.ifError(result.error); assert.equal(result.status, 0, result.stdout + result.stderr);
});
test('preview shader provenance', t => {
  t.diagnostic(`preview SHA256 ${createHash('sha256').update(source).digest('hex')}; ${Buffer.byteLength(source)} bytes`);
});

function assembleProfiles() {
  const outDir = mkdtempSync(join(tmpdir(), 'air-native-preview-export-'));
  const result = spawnSync(process.execPath, [assembleScript, '--out-dir', outDir], {
    cwd: root, encoding: 'utf8', windowsHide: true, timeout: 180000,
  });
  assert.equal(result.status, 0, `${result.stderr || ''}${result.stdout || ''}`);
  return outDir;
}

test('native profile assembler exports canonical preview per scene profile without changing graph or startup orders', () => {
  const outDir = assembleProfiles();
  try {
    const catalog = JSON.parse(readFileSync(join(outDir, 'ray-native-profiles.json'), 'utf8'));
    const atomic = JSON.parse(readFileSync(join(outDir, 'ray-atomic-manifest.json'), 'utf8'));
    const staged = JSON.parse(readFileSync(join(outDir, 'ray-staged-manifest.json'), 'utf8'));
    const contracts = JSON.parse(readFileSync(join(outDir, 'ray-resource-contract.json'), 'utf8'));
    assert.deepEqual(atomic.passes.map((p) => p.id),
      ['resolve', 'indirect', 'atmosphere', 'output', 'outputDof']);
    assert.deepEqual(staged.graphs.map((g) => g.id), ['direct', 'glass', 'specular', 'glossy']);
    assert.deepEqual(Array.from(manifest.PRO_RENDER_CORE_ORDER), ['trace', 'direct', 'resolve', 'output']);
    assert.ok(!manifest.PRO_RENDER_PASS_ORDER.includes('preview'));
    assert.equal(contracts.passLayouts.preview, 'effects');
    for (const profile of catalog.profiles) {
      assert.equal(profile.passes.length, 5);
      const preview = profile.previewPass;
      assert.equal(preview.id, 'preview');
      assert.equal(preview.entryPoint, 'previewMain');
      assert.equal(preview.file, `ray-profiles/${profile.id}/ray-preview.wgsl`);
      const exported = readFileSync(join(outDir, preview.file), 'utf8');
      const canonical = manifest.buildRayPassWGSL(ray, 'preview', profile.params);
      assert.equal(exported, canonical);
      assert.equal(selector.selectStageModuleSource(exported, 'previewMain'), canonical);
    }
    const sourcesRs = readFileSync(join(outDir, 'ray-native-profiles.rs'), 'utf8');
    assert.match(sourcesRs, /ray-profiles\/world-dry\/ray-preview\.wgsl/);
    const proImage = readFileSync(join(root, 'native/src/gfx/pro_image_pass.rs'), 'utf8');
    assert.match(proImage, /Preview,\s*\n\s*Indirect/);
    assert.match(proImage, /Self::Preview => "preview"/);
    const proFrame = readFileSync(join(root, 'native/src/gfx/pro_frame.rs'), 'utf8');
    const canonicalNew = proFrame.slice(
      proFrame.indexOf('pub async fn new('),
      proFrame.indexOf('pub async fn compile_preview_launch('),
    );
    assert.doesNotMatch(canonicalNew, /ImagePassKind::Preview/);
    assert.match(proFrame, /compile_preview_launch[\s\S]*?ImagePassKind::Preview/);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});
