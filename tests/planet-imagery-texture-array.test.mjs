import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('browser terrain array owner exposes atomic inactive-layer path behind QA gate', () => {
  const root = new URL('../', import.meta.url);
  const textures = readFileSync(new URL('rhi/webgpu-textures.js', root), 'utf8');
  const webgpu = readFileSync(new URL('rhi/webgpu.js', root), 'utf8');
  const uniforms = readFileSync(new URL('rhi/webgpu-uniforms.js', root), 'utf8');
  const scene = readFileSync(new URL('shaders/webgpu/ray-scene.js', root), 'utf8');

  assert.match(textures, /bmngAtomicInactiveLayerUpload/);
  assert.match(textures, /imageryUploadSerial/);
  assert.match(textures, /publishBmngImageryPrimary/);
  assert.match(textures, /bmngInactivePhysicalLayer/);
  assert.match(textures, /packBmngTerrainBlend/);
  assert.doesNotMatch(
    textures,
    /const inactiveLayer = bmngInactivePhysicalLayer[\s\S]{0,160}terrainTileUniform\.fill\(0\)/,
  );
  assert.match(webgpu, /bmngAtomicInactiveLayerUploadOptIn/);
  assert.match(webgpu, /bmngAtomicInactiveLayer/);
  assert.match(webgpu, /bmngTerrainBlendUniform: sceneTextures\.bmngTerrainBlendUniform/);
  assert.match(uniforms, /uniformData\[124/);
  assert.match(uniforms, /uniformData\[128/);
  assert.match(scene, /BMNG_PRIMARY_PHYSICAL_SCALE/);
});

test('solid scene texture owner remains isolated from planet imagery array controls', () => {
  const textures = readFileSync(new URL('../rhi/webgpu-textures.js', import.meta.url), 'utf8');
  assert.match(textures, /bmngTerrainArrayLayerCount\(surfaceImagery\)/);
  assert.match(
    textures,
    /!bmngAtomicInactiveLayerUpload \|\| bmngTerrainArrayLayerCount\(surfaceImagery\) < 2/,
  );
});