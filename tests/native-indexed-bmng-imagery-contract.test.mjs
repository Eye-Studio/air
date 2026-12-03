import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BMNG_PACK } from '../engine/world/bmng-source.mjs';
import { BMNG_PYRAMID, BMNG_PYRAMID_RECIPE } from '../engine/world/bmng-pyramid-source.mjs';
import { imageryWindowAt } from '../engine/world/planet-imagery-window.mjs';
import {
  INDEXED_BMNG_CONTRACT,
  INDEXED_BMNG_METADATA_BYTE_LIMIT,
  INDEXED_BMNG_PACK_ROOT,
  INDEXED_BMNG_PACK_ROOT_REL,
  INDEXED_BMNG_TILE_BYTE_LIMIT,
  INDEXED_BMNG_TILE_SIZE,
  indexedBmngColumnKey,
  indexedBmngTileJpegRelFromKey,
  indexedBmngZ7WindowPlan,
} from '../tools/helpers/indexed-bmng-imagery-contract.mjs';

test('indexed BMNG z7 stitches column zero after column 255', () => {
  const plan = indexedBmngZ7WindowPlan(255, 126);
  assert.deepEqual(plan.tiles.map(tile => tile.key),
    ['imagery/7/255/126', 'imagery/7/0/126', 'imagery/7/255/127', 'imagery/7/0/127']);
  assert.deepEqual([plan.bounds.lonMin, plan.bounds.lonMax], [178.59375, 181.40625]);
  assert.throws(() => indexedBmngZ7WindowPlan(256, 0), RangeError);
});
import { indexedBmngQaFixtureEastWindow } from '../tools/helpers/indexed-bmng-qa-fixture-contract.mjs';

test('shared indexed BMNG contract mirrors pinned pyramid and base pack sources', () => {
  assert.equal(INDEXED_BMNG_PACK_ROOT, BMNG_PYRAMID.root);
  assert.equal(INDEXED_BMNG_PACK_ROOT_REL, 'assets/world/imagery/nasa-bmng-august/tiles-lod');
  assert.equal(INDEXED_BMNG_CONTRACT.recipe, BMNG_PYRAMID_RECIPE);
  assert.equal(INDEXED_BMNG_CONTRACT.manifestSha256, BMNG_PYRAMID.sha256);
  assert.equal(INDEXED_BMNG_CONTRACT.manifestBytes, BMNG_PYRAMID.bytes);
  assert.equal(INDEXED_BMNG_CONTRACT.baseManifestSha256, BMNG_PACK.sha256);
  assert.equal(INDEXED_BMNG_CONTRACT.sourceSha256, BMNG_PACK.sourceSha256);
  assert.equal(INDEXED_BMNG_CONTRACT.minZoom, 1);
  assert.equal(INDEXED_BMNG_CONTRACT.maxZoom, 7);
  assert.equal(INDEXED_BMNG_METADATA_BYTE_LIMIT, 65536);
  assert.equal(INDEXED_BMNG_TILE_BYTE_LIMIT, 2 * 1024 * 1024);
  assert.equal(INDEXED_BMNG_TILE_SIZE, 512);
});

test('tile and column path helpers match indexed imagery key layout', () => {
  assert.equal(indexedBmngTileJpegRelFromKey('imagery/7/127/47'), '7/127/47.jpg');
  assert.throws(() => indexedBmngTileJpegRelFromKey('terrain/7/0/0'), /invalid tile key/);
  assert.equal(indexedBmngColumnKey(7, 128), '7/128');
});

test('BMNG terrain binding 5 is one D2Array slot with layer-0 sampling substrate', () => {
  const root = new URL('../', import.meta.url);
  const header = readFileSync(new URL('shaders/webgpu/ray-header.js', root), 'utf8');
  const scene = readFileSync(new URL('shaders/webgpu/ray-scene.js', root), 'utf8');
  const browserPipelines = readFileSync(new URL('rhi/webgpu-pro-pipelines.js', root), 'utf8');
  const browserTextures = readFileSync(new URL('rhi/webgpu-textures.js', root), 'utf8');
  const nativePipelines = readFileSync(new URL('native/src/gfx/pipelines.rs', root), 'utf8');
  const nativeTextures = readFileSync(new URL('native/src/gfx/textures.rs', root), 'utf8');
  const mipmap = readFileSync(new URL('native/src/gfx/mipmap.rs', root), 'utf8');
  assert.match(header, /@binding\(5\) var terrainTexture: texture_2d_array<f32>/);
  assert.match(scene, /BMNG_TERRAIN_ACTIVE_LAYER: u32 = 0u/);
  assert.match(scene, /textureSampleLevel\(terrainTexture, groundSampler, pixelUv, BMNG_TERRAIN_ACTIVE_LAYER, lod\)/);
  assert.doesNotMatch(scene, /textureSampleLevel\(terrainTexture, groundSampler, pixelUv, lod, BMNG_TERRAIN_ACTIVE_LAYER\)/);
  assert.match(browserPipelines, /binding: 5, visibility: stage, texture: \{ sampleType: 'float', viewDimension: '2d-array' \}/);
  assert.match(browserTextures, /terrainTexture\.createView\(\{ dimension: '2d-array' \}\)/);
  assert.match(browserTextures, /createView\(\{\s*dimension: '2d',\s*baseMipLevel:/);
  assert.match(browserTextures, /viewDimension: '2d', multisampled: false/);
  assert.match(browserTextures, /bmngTerrainArrayLayerCount/);
  assert.match(nativePipelines, /texture_binding_2d_array\(5, visibility\)/);
  assert.match(nativeTextures, /prevalidate_bmng_terrain_layer_write/);
  assert.match(nativeTextures, /encode_layer/);
  assert.match(mipmap, /pub fn encode_layer/);
});

test('indexed z7 window plan matches imageryWindowAt tile order and terrain_tile ABI', () => {
  const window = imageryWindowAt(23, 0, 7);
  const plan = indexedBmngZ7WindowPlan(127, 47);
  assert.equal(plan.key, window.key);
  assert.deepEqual(plan.bounds, window.bounds);
  assert.deepEqual(plan.terrainTile, [
    window.bounds.latMax,
    window.bounds.lonMin,
    window.bounds.lonMax,
    window.bounds.latMin,
  ]);
  assert.equal(plan.tiles.length, 4);
  for (let i = 0; i < 4; i++) {
    assert.equal(plan.tiles[i].key, window.tiles[i].tile.key);
    assert.equal(plan.tiles[i].offsetX, window.tiles[i].offsetX);
    assert.equal(plan.tiles[i].offsetY, window.tiles[i].offsetY);
  }
  const east = indexedBmngQaFixtureEastWindow();
  const eastPlan = indexedBmngZ7WindowPlan(128, 47);
  assert.equal(eastPlan.key, east.key);
  assert.deepEqual(eastPlan.tiles.map(t => t.key), east.tiles.map(e => e.tile.key));
});
