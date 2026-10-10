import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

const root = fileURLToPath(new URL('../', import.meta.url));
const context = { window: {} };
const water = await import(pathToFileURL(resolve(root, 'shaders/webgpu/water-secondary-registration.mjs')));
water.registerWaterSecondaryGeometry(context.window);
const wetPath = resolve(root, 'shaders/webgpu/surface-wetness-registration.mjs');
if (existsSync(wetPath)) (await import(pathToFileURL(wetPath))).registerSurfaceWetness(context.window);
vm.createContext(context);
vm.runInContext(readFileSync(resolve(root, 'engine/water/wave-model.js'), 'utf8'), context);
const directory = resolve(root, 'shaders/webgpu');
const files = readdirSync(directory).filter(name => name.startsWith('ray-') && name.endsWith('.js')
  && name !== 'ray-pass-manifest.js').sort();
files.push('ray-pass-manifest.js');
for (const file of files) vm.runInContext(readFileSync(resolve(directory, file), 'utf8'), context, { filename: file });
const builder = context.window.EngineGlassTransportBuilder;
const source = context.window.EngineRayPassManifest.buildRayPassWGSL(
  context.window.EngineShaderChunks.webgpuRay, 'glass', { maxSpheres: 32 });
const result = builder.generateGlassContinuations(source);
const entry = name => builder.functionRange(result.files[name], 'glassMain').text;

test('glass preparation writes only complete base; parents keep expand ownership', () => {
  const prepare = entry('glass-prepare.wgsl');
  assert.match(prepare, /var record: GlassStagePixel;/);
  assert.match(prepare, /glassStageRecords\[recordIndex\]\.base = record;/);
  assert.doesNotMatch(prepare, /glassStageRecords\[recordIndex\] =|\.parents\[/);
  for (const name of ['glass-expand.wgsl', 'glass-lighting.wgsl']) {
    const body = entry(name);
    assert.match(body, /if \(base\.isGlass < 0\.5\) \{ return; \}/);
    assert.match(body, /legIndex < u32\(base\.legCount\)/);
  }
  assert.match(entry('glass-expand.wgsl'),
    /glassStageRecords\[recordIndex\]\.parents\[legIndex\] = continuationExpand\(base\.legs\[legIndex\]\);/);
  assert.match(builder.functionRange(result.helpersWGSL, 'continuationExpand').text,
    /var parent: GlassContinuationParent;/);
  assert.match(entry('glass-compose.wgsl'), /if \(glassStageRecords\[recordIndex\]\.base\.isGlass > 0\.5\)/);
});

test('record ABI, used-parent bounds and output flow remain intact', () => {
  const layout = result.manifest.layouts.GlassContinuationPixel;
  assert.equal(layout.stride, 3024);
  assert.equal(layout.members.find(member => member.name === 'parents').offset, 528);
  const compose = builder.functionRange(result.helpersWGSL, 'continuationCompose').text;
  assert.match(compose, /legIndex < u32\(record\.base\.legCount\)/);
  assert.match(compose, /record\.parents\[legIndex\]/);
  assert.match(entry('glass-compose.wgsl'), /textureStore\(fxScratch, pixel, vec4f\(color, packAtmosphereDistance\(atmosphereDist\)\)\)/);
  assert.match(entry('glass-compose.wgsl'), /textureLoad\(litColor, pixel\)\.rgb/);
});

test('native assembly loads shared water/motion dependencies and tracks wave changes', () => {
  const assembly = readFileSync(resolve(root, 'native/tools/assemble-shaders.mjs'), 'utf8');
  for (const dependency of ['engine/water/wave-model.js', 'shaders/webgpu/ray-water.js',
    'shaders/webgpu/ray-motion.js']) assert.ok(assembly.includes(dependency), dependency);
  assert.match(assembly, /registerWaterSecondaryGeometry\(ctx\.window\)/);
  const build = readFileSync(resolve(root, 'native/build.rs'), 'utf8');
  assert.match(build, /rerun-if-changed=\.\.\/engine\/water(?:\/wave-model\.js)?/);
});

