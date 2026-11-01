import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { exportSurfaceContract } from '../native/tools/export-surface-contract.mjs';

const root = new URL('../', import.meta.url);
const read = (rel) => readFileSync(new URL(rel, root), 'utf8');

const rayHeader = read('shaders/webgpu/ray-header.js');
const browserPipelines = read('rhi/webgpu-pro-pipelines.js');
const nativePipelines = read('native/src/gfx/pipelines.rs');
const nativeSceneBuffers = read('native/src/gfx/scene_buffers.rs');

function loadPacket(rel) {
  const window = {};
  vm.runInNewContext(read(rel), {
    window, Math, Float32Array, RangeError, Object, Array, Number, parseInt,
  });
  return window;
}

const terrainApi = loadPacket('engine/terrain/gpu-packet.js').EngineTerrainGpuPacket;
const waterApi = loadPacket('engine/water/gpu-packet.js').EngineWaterGpuPacket;

test('shared WGSL and browser host declare terrain/water storage at bindings 16/17', () => {
  assert.match(rayHeader, /@group\(0\) @binding\(16\) var<storage, read> terrainPatch: array<f32>;/);
  assert.match(rayHeader, /@group\(0\) @binding\(17\) var<storage, read> waterSurface: array<f32>;/);
  assert.match(rayHeader, /const TERRAIN_HEADER_FLOATS: i32 = 32;/);
  assert.match(browserPipelines, /binding:\s*16[\s\S]*?read-only-storage/);
  assert.match(browserPipelines, /binding:\s*17[\s\S]*?read-only-storage/);
  assert.match(browserPipelines, /function createSceneBindGroup\(buffer,\s*reliefBuffer = sceneBuffers\.globalReliefBuffer,\s*terrainBuffer = sceneBuffers\.terrainBuffer\)/);
  assert.match(browserPipelines, /binding:\s*16,\s*resource:\s*\{\s*buffer:\s*terrainBuffer\s*\}/);
  assert.match(browserPipelines, /binding:\s*17,\s*resource:\s*\{\s*buffer:\s*sceneBuffers\.waterBuffer\s*\}/);
});

test('CPU packets expose 32-float disabled headers matching shader ABI', () => {
  assert.equal(terrainApi.HEADER_FLOATS, 32);
  assert.equal(waterApi.HEADER_FLOATS, 32);
  assert.equal(waterApi.CAPACITY_BYTES, 128);
  const disabledTerrain = terrainApi.packDisabled();
  const disabledWater = waterApi.packDisabled();
  assert.equal(disabledTerrain.length, 32);
  assert.equal(disabledWater.length, 32);
  assert.equal(disabledTerrain[1], 0);
  assert.equal(disabledWater[1], 0);
});

test('native SceneBuffers starts disabled and admits validated surface packet storage', () => {
  assert.match(nativeSceneBuffers, /pub const TERRAIN_HEADER_FLOATS: u64 = terrain::HEADER_FLOATS as u64;/);
  assert.match(nativeSceneBuffers, /pub const WATER_SURFACE_HEADER_FLOATS: u64 = water::HEADER_FLOATS as u64;/);
  const generated=exportSurfaceContract();
  for(const [name,api] of [['terrain',terrainApi],['water',waterApi]]) {
    assert.match(generated,new RegExp(`pub mod ${name} \\{[^}]*pub const HEADER_FLOATS: usize = ${api.HEADER_FLOATS};`));
  }
  assert.match(nativeSceneBuffers, /pub const TERRAIN_HEADER_BYTES: u64 = TERRAIN_HEADER_FLOATS \* 4;/);
  assert.match(nativeSceneBuffers, /pub const WATER_SURFACE_HEADER_BYTES: u64 = WATER_SURFACE_HEADER_FLOATS \* 4;/);
  assert.match(nativeSceneBuffers, /pub terrain_buffer: wgpu::Buffer/);
  assert.match(nativeSceneBuffers, /\n\s+water_buffer: wgpu::Buffer/);
  assert.match(nativeSceneBuffers, /fn water_buffer\(&self\) -> &wgpu::Buffer/);
  assert.match(nativeSceneBuffers, /mapped_at_creation: true/);
  assert.match(nativeSceneBuffers, /view\.fill\(0\)/);
  assert.match(nativeSceneBuffers, /TERRAIN_HEADER_BYTES/);
  assert.match(nativeSceneBuffers, /WATER_SURFACE_HEADER_BYTES/);
  // Existing primitive uploads retained; water uploads now track enabled state.
  assert.match(nativeSceneBuffers, /queue\.write_buffer\(\s*&self\.sphere_buffer/);
  assert.match(nativeSceneBuffers, /queue\.write_buffer\(\s*&self\.box_buffer/);
  assert.match(nativeSceneBuffers, /queue\.write_buffer\(\s*&self\.line_light_buffer/);
  assert.match(nativeSceneBuffers, /queue\.write_buffer\(\s*&self\.character_buffer/);
  const uploadTerrain=nativeSceneBuffers.slice(nativeSceneBuffers.indexOf('pub fn upload_terrain('),nativeSceneBuffers.indexOf('pub fn terrain_enabled('));
  assert.ok(uploadTerrain.indexOf('surface_packets::terrain_origins(data)?') < uploadTerrain.indexOf('create_zeroed_storage'));
  assert.ok(uploadTerrain.indexOf('surface_packets::terrain_origins(data)?') < uploadTerrain.indexOf('queue.write_buffer'));
  assert.match(uploadTerrain,/self\.terrain_origins = origins/);
  const rebase=nativeSceneBuffers.slice(nativeSceneBuffers.indexOf('pub fn encode_surface_rebase('));
  assert.match(rebase,/encoder\.copy_buffer_to_buffer/);
  assert.equal(rebase.includes('queue.write_buffer'),false);
  const uploadWater = nativeSceneBuffers.slice(nativeSceneBuffers.indexOf('pub fn upload_water('));
  assert.ok(uploadWater.indexOf('enabled && !self.allows_water') < uploadWater.indexOf('queue.write_buffer'));
  assert.match(uploadWater, /self\.water_enabled = enabled/);
});

test('native scene layout and bind group include storage entries 16/17 with header min sizes', () => {
  assert.match(nativePipelines,/create_scene_bind_group_layout\(device, wgpu::ShaderStages::FRAGMENT\)/);
  assert.match(readFileSync(new URL('../native/src/gfx/pro_trace.rs',import.meta.url),'utf8'),
    /create_scene_bind_group_layout\(device, wgpu::ShaderStages::COMPUTE\)/);
  assert.match(
    nativePipelines,
    /storage_binding_min\(\s*16,\s*visibility,\s*TERRAIN_HEADER_BYTES,?\s*\)/,
  );
  assert.match(
    nativePipelines,
    /storage_binding_min\(\s*17,\s*visibility,\s*WATER_SURFACE_HEADER_BYTES,?\s*\)/,
  );
  assert.match(
    nativePipelines,
    /binding:\s*16,\s*resource:\s*scene_buffers\.terrain_buffer\.as_entire_binding\(\)/,
  );
  assert.match(
    nativePipelines,
    /binding:\s*17,\s*resource:\s*scene_buffers\.water_buffer\(\)\.as_entire_binding\(\)/,
  );
  assert.match(nativePipelines, /texture_binding\(15, visibility\)/);
});
