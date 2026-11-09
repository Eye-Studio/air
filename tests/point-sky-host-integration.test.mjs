import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { matchesSkyIndirectFrame } from '../rhi/webgpu-sky-indirect.mjs';
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('target dispatcher gives staged point sky owned encoder and groups, or exactly one canonical fallback', () => {
  const source = read('rhi/webgpu-frame-targets.js'), start = source.indexOf('      dispatchProRender(');
  const method = source.slice(start, source.indexOf('      dispose: destroyFrameTextures', start)).trim().replace(/,$/, '');
  const api = vm.runInNewContext(`({${method}})`, { targetWidth: 32, targetHeight: 24, currentViewSlot: 0, aerialComparison: null });
  const scene = {}, indirect = {}, events = [], encoder = { beginComputePass() {
    events.push('canonical'); return { setPipeline() {}, setBindGroup() {}, dispatchWorkgroups() {}, end() {} };
  } };
  let admitted = true;
  const pro = { pipelines: { indirect: {} }, getDispatchPlan: () => ({ passes: ['indirect'] }),
    encodePointSkyIndirect(request) {
      assert.equal(request.encoder, encoder); assert.equal(request.sceneGroup, scene);
      assert.equal(request.indirectGroup, indirect); assert.equal(request.groupsX, 2); assert.equal(request.groupsY, 3);
      events.push('staged'); return admitted;
    } };
  const options = { pointSkyIndirect: { encoder: {}, sceneGroup: {}, indirectGroup: {}, groupsX: 100 }, viewWidth: 9, viewHeight: 17 };
  api.dispatchProRender(encoder, pro, scene, { indirect }, options); assert.deepEqual(events, ['staged']);
  admitted = false; api.dispatchProRender(encoder, pro, scene, { indirect }, options);
  assert.deepEqual(events, ['staged', 'staged', 'canonical']);
});

test('actual RHI input seam snapshots uploaded uniforms and geometry epochs only after exact frame match', () => {
  const source = read('rhi/webgpu.js'), marker = '          proDispatch.pointSkyIndirect = ', start = source.indexOf(marker);
  assert.ok(start >= 0);
  const expression = source.slice(start + marker.length, source.indexOf('          targets.dispatchProRender(', start)).trim().replace(/;$/, '');
  const dispatchStart = source.lastIndexOf('          const proDispatch = {', start);
  assert.ok(source.lastIndexOf('device.queue.writeBuffer(uniformBuffers[viewSlot], 0, uniformData);', start) > dispatchStart,
    'Snapshot must follow the final aerial-selection uniform upload');
  const descriptor = { enabled: true, indirectEnabled: true, atmosphereEnabled: true, sunEnabled: true,
    modelRevision: 'test', bodyId: 'earth', bodyCenter: [0, -6371000, 0], radius: 6371000,
    anchor: [0, 8, 0], east: [1, 0, 0], up: [0, 1, 0], north: [0, 0, 1], sunDirection: [0, 1, 0],
    sunIntensity: 36, atmosphereDensity: 1, atmosphereThickness: 1, resolution: [64, 32] };
  const uniforms = new Float32Array(128); uniforms[41] = 1; uniforms[43] = 36; uniforms[44] = 1;
  uniforms[46] = 1; uniforms[47] = 1; uniforms[48] = 1; uniforms[57] = -6371000; uniforms[89] = 6371000;
  let snapshots = 0; const geometry = { terrain: {}, relief: {} };
  const frame = { pointSkyIndirectInput: { descriptor, renderOrigin: [0, 0, 0], uniforms: 'forged', geometry: 'forged' } };
  const scope = { frame, uniformData: uniforms, view: { renderOrigin: { x: 0, y: 0, z: 0 } },
    window: { EnginePointSkyIndirect: { matchesFrame: matchesSkyIndirectFrame } },
    sceneBuffers: { getGeometrySnapshot() { snapshots++; return geometry; } } };
  const evaluate = () => vm.runInNewContext(`(${expression})`, scope);
  uniforms[23] = 1;
  const result = evaluate(); assert.equal(result.geometry, geometry); assert.equal(snapshots, 1);
  assert.equal(result.uniforms[23], 1);
  assert.notEqual(result.uniforms, uniforms); assert.deepEqual(result.uniforms, uniforms);
  uniforms[59] = 7; assert.equal(result.uniforms[59], 0, 'Capture survives later eye/frame packing');
  frame.pointSkyIndirectInput = { ...frame.pointSkyIndirectInput, descriptor: { ...descriptor, sunIntensity: 1 } };
  assert.equal(evaluate(), null); assert.equal(snapshots, 1);
  frame.pointSkyIndirectInput = null; assert.equal(evaluate(), null); assert.equal(snapshots, 1);
});
