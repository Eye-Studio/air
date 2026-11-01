import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createPlanetSurfaceCellMesh } from '../engine/terrain/planet-surface-mesh.mjs';
import { createPlanetMeshCover } from '../engine/terrain/planet-mesh-cover.mjs';
import { createPlanetMeshSeedPass, packPlanetSeedFrame } from '../rhi/planet-mesh-seed-pass.mjs';
import { PLANET_MESH_SEED_WGSL, createPlanetMeshSeedWGSL } from '../shaders/webgpu/planet-mesh-seed.mjs';

const f32 = Math.fround;
const viewport = { x: 0, y: 0, width: 512, height: 384 };
const camera = { position: { x: .125, y: -.0625, z: 6371010.15625 },
  right: { x: 1, y: 0, z: 0 }, up: { x: 0, y: 1, z: 0 }, forward: { x: 0, y: 0, z: -1 }, fov: 55 };
const base = { cell: { face: 'pz', level: 0, x: 0, y: 0 }, radius: 6371000,
  relief: { verticalCrs: 3855, sampleHeight() { return .123456789; } }, generation: 'body-split-test', cells: 4 };
const makeMesh = () => createPlanetSurfaceCellMesh({ ...base, bodySplit: true });
function relative(mesh, vertex, frame) {
  return [0, 1, 2].map(k => f32(f32(mesh.bodyHigh[vertex * 3 + k] - frame[k])
    + f32(mesh.bodyLow[vertex * 3 + k] - frame[20 + k])));
}
function gpu() {
  const buffers = [], writes = [], layouts = [], pipelines = [], passes = [], modules = [];
  const device = {
    limits: { maxBufferSize: 1e7, maxTextureDimension2D: 16384 },
    queue: { writeBuffer(buffer, offset, array) { writes.push({ buffer, offset, array: array.slice() }); } },
    createBindGroupLayout(d) { layouts.push(d); return d; },
    createPipelineLayout: d => d, createBindGroup: d => d,
    createShaderModule(d) { modules.push(d); return { ...d, getCompilationInfo: async () => ({ messages: [] }) }; },
    async createRenderPipelineAsync(d) { pipelines.push(d); return d; },
    createBuffer(d) { const b = { ...d, destroyed: 0, destroy() { this.destroyed++; } }; buffers.push(b); return b; },
  };
  const encoder = { beginRenderPass(descriptor) {
    const calls = []; passes.push({ descriptor, calls });
    return Object.fromEntries(['setPipeline', 'setBindGroup', 'setViewport', 'setScissorRect',
      'setVertexBuffer', 'setIndexBuffer', 'drawIndexed', 'end'].map(name => [name, (...args) => calls.push([name, ...args])]));
  } };
  return { device, encoder, buffers, writes, layouts, pipelines, passes, modules };
}

test('body high/low encodes canonical f64 positions, not rounded local positions plus anchor', () => {
  const mesh = makeMesh(), normal = createPlanetSurfaceCellMesh(base);
  assert.equal(normal.bodyHigh, undefined);
  assert.deepEqual(normal.positions, mesh.positions);
  assert.deepEqual(normal.indices, mesh.indices);
  let maxError = 0, distinguishesLocal = false;
  for (let j = 0; j <= base.cells; j++) for (let i = 0; i <= base.cells; i++) {
    const raw = [2 * i / base.cells - 1, 2 * j / base.cells - 1, 1];
    const length = Math.hypot(...raw), vertex = j * (base.cells + 1) + i;
    const exact = raw.map(v => v / length * (base.radius + .123456789));
    let error2 = 0;
    for (const [k, axis] of ['x', 'y', 'z'].entries()) {
      const at = vertex * 3 + k;
      assert.equal(mesh.bodyHigh[at], f32(exact[k]));
      assert.equal(mesh.bodyLow[at], f32(exact[k] - f32(exact[k])));
      error2 += (exact[k] - (mesh.bodyHigh[at] + mesh.bodyLow[at])) ** 2;
      if (mesh.bodyLow[at] !== f32(mesh.anchor[axis] + mesh.positions[at] - mesh.bodyHigh[at])) distinguishesLocal = true;
    }
    maxError = Math.max(maxError, Math.sqrt(error2));
  }
  assert.equal(mesh.maxBodySplitErrorMeters, maxError);
  assert.ok(maxError < 2e-8 && distinguishesLocal);
});

test('camera/body subtraction happens in f64 before split, near Earth and after 1e12 translation', () => {
  const mesh = makeMesh(), centerVertex = 12;
  for (const translation of [0, 1e12]) {
    const bodyCenter = { x: translation, y: -translation, z: translation };
    const movedCamera = { ...camera, position: Object.fromEntries(['x', 'y', 'z'].map(axis =>
      [axis, bodyCenter[axis] + camera.position[axis]])) };
    const frame = packPlanetSeedFrame({ anchor: mesh.anchor, camera: movedCamera, viewport, bodySplit: true, bodyCenter });
    assert.equal(frame.byteLength, 96);
    for (const [k, axis] of ['x', 'y', 'z'].entries()) {
      const exact = movedCamera.position[axis] - bodyCenter[axis];
      assert.equal(frame[k], f32(exact));
      assert.equal(frame[20 + k], f32(exact - f32(exact)));
      assert.ok(Math.abs((frame[k] + frame[20 + k]) - exact) < 2e-8);
    }
    const actual = relative(mesh, centerVertex, frame);
    const exactBody = [0, 0, base.radius + .123456789];
    for (const [k, axis] of ['x', 'y', 'z'].entries()) {
      const exactRelative = exactBody[k] - (movedCamera.position[axis] - bodyCenter[axis]);
      assert.ok(Math.abs(actual[k] - exactRelative) < 1e-6, 'near-surface float emulation agrees with f64 relative');
    }
  }
});

test('full cover always supplies split streams, including matching stitched and cross-face edges', () => {
  const cover = createPlanetMeshCover({ generation: 'split-cover', radius: base.radius, relief: base.relief,
    cells: 2, refine: [{ face: 'px', level: 2, x: 0, y: 0 }] });
  const seen = new Map(); let repeats = 0, crossFace = 0, mixedLevel = 0, payload = 0;
  for (const mesh of cover.meshes) {
    assert.equal(mesh.bodyHigh.length, mesh.positions.length);
    assert.equal(mesh.bodyLow.length, mesh.positions.length);
    assert.ok(Number.isFinite(mesh.maxBodySplitErrorMeters));
    payload += mesh.positions.byteLength + mesh.indices.byteLength + mesh.heights.byteLength
      + mesh.bodyHigh.byteLength + mesh.bodyLow.byteLength;
    const frame = packPlanetSeedFrame({ anchor: mesh.anchor, camera, viewport, bodySplit: true });
    for (let vertex = 0; vertex < mesh.positions.length / 3; vertex++) {
      const high = Array.from(mesh.bodyHigh.subarray(vertex * 3, vertex * 3 + 3));
      const low = Array.from(mesh.bodyLow.subarray(vertex * 3, vertex * 3 + 3));
      const key = high.map((h, k) => (h + low[k]).toFixed(5)).join('/');
      const value = { high, low, relative: relative(mesh, vertex, frame), face: mesh.cell.face, level: mesh.cell.level };
      if (seen.has(key)) {
        const old = seen.get(key); repeats++;
        assert.deepEqual(high, old.high); assert.deepEqual(low, old.low);
        assert.deepEqual(value.relative, old.relative, 'same shared point has identical emulated shader position');
        if (old.face !== value.face) crossFace++;
        if (old.level !== value.level) mixedLevel++;
      } else seen.set(key, value);
    }
  }
  assert.ok(repeats > 0 && crossFace > 0 && mixedLevel > 0);
  assert.equal(cover.payloadBytes, payload);
  assert.ok(payload <= cover.upperPayloadBytes);
});

test('split seed mock uses 96B frames, two vertex streams, owned uploads and indexed draw lifecycle', async () => {
  const g = gpu(), mesh = makeMesh();
  const owner = await createPlanetMeshSeedPass(g.device, { bodySplit: true, maxDraws: 1, maxMeshes: 1 });
  assert.equal(g.layouts[0].entries[0].buffer.minBindingSize, 96);
  assert.deepEqual(g.pipelines[0].vertex.buffers, [0, 1].map(shaderLocation =>
    ({ arrayStride: 12, attributes: [{ shaderLocation, offset: 0, format: 'float32x3' }] })));
  assert.equal(g.pipelines[0].depthStencil.depthCompare, 'greater');
  assert.equal(g.pipelines[0].fragment.targets[0].format, 'rgba32float');
  assert.equal(g.modules[0].code, createPlanetMeshSeedWGSL({ bodySplit: true }));
  const handle = owner.upload(mesh);
  assert.equal(g.buffers.length, 3);
  for (const [i, data] of [mesh.bodyHigh, mesh.bodyLow, mesh.indices].entries()) {
    assert.deepEqual(g.writes[i].array, data);
    assert.equal(g.buffers[i].usage, i === 2 ? 24 : 40);
  }
  const targets = { camera, viewport, hitView: {}, depthView: {}, clear: true };
  assert.throws(() => owner.encode(g.encoder, handle, targets), /beginFrame/);
  owner.beginFrame(); owner.encode(g.encoder, handle, targets);
  assert.equal(g.buffers[3].size, 96);
  assert.deepEqual(g.writes[3].array, packPlanetSeedFrame({ anchor: mesh.anchor, camera, viewport, bodySplit: true }));
  const pass = g.passes[0];
  assert.deepEqual(pass.calls.filter(call => call[0] === 'setVertexBuffer'),
    [['setVertexBuffer', 0, g.buffers[0]], ['setVertexBuffer', 1, g.buffers[1]]]);
  assert.deepEqual(pass.calls.find(call => call[0] === 'setIndexBuffer'), ['setIndexBuffer', g.buffers[2], 'uint32']);
  assert.deepEqual(pass.calls.find(call => call[0] === 'drawIndexed'), ['drawIndexed', mesh.indices.length]);
  assert.equal(pass.calls.at(-1)[0], 'end');
  assert.equal(pass.descriptor.colorAttachments[0].loadOp, 'clear');
  assert.equal(pass.descriptor.depthStencilAttachment.depthClearValue, 0);
  assert.throws(() => owner.encode(g.encoder, handle, targets), /draw budget/);
  owner.beginFrame(); owner.encode(g.encoder, handle, { ...targets, clear: false });
  assert.equal(g.buffers.length, 4, 'frame slot reused across retired mock frames');
  assert.equal(g.passes[1].descriptor.colorAttachments[0].loadOp, 'load');
  assert.equal(owner.releaseMesh(handle), true);
  assert.equal(owner.releaseMesh(handle), false);
  assert.throws(() => owner.encode(g.encoder, handle, targets), /unknown mesh/);
  owner.dispose(); owner.dispose();
  assert.ok(g.buffers.every(buffer => buffer.destroyed === 1));
  assert.throws(() => owner.upload(mesh), /closed/);
});

test('default seed remains single stream/80B and preserves the unchanged shader constant', async () => {
  assert.equal(createPlanetMeshSeedWGSL(), PLANET_MESH_SEED_WGSL);
  assert.equal(createPlanetMeshSeedWGSL({ bodySplit: false }), PLANET_MESH_SEED_WGSL);
  const g = gpu(), owner = await createPlanetMeshSeedPass(g.device);
  assert.equal(g.layouts[0].entries[0].buffer.minBindingSize, 80);
  assert.equal(g.pipelines[0].vertex.buffers.length, 1);
  assert.equal(g.modules[0].code, PLANET_MESH_SEED_WGSL);
  assert.equal(packPlanetSeedFrame({ anchor: makeMesh().anchor, camera, viewport }).byteLength, 80);
  owner.dispose();
});

test('bad split schemas and bad draw inputs reject before GPU buffer allocation', async () => {
  const g = gpu();
  await assert.rejects(createPlanetMeshSeedPass(g.device, { bodySplit: 1 }), /bodySplit/);
  assert.equal(g.layouts.length, 0);
  const owner = await createPlanetMeshSeedPass(g.device, { bodySplit: true });
  for (const mutate of [m => delete m.bodyHigh, m => m.bodyLow = new Float64Array(m.bodyLow),
    m => m.bodyHigh = new Float32Array(3), m => m.bodyLow[0] = NaN,
    m => m.bodyHigh[0] = Infinity, m => m.indices[0] = 999999, m => m.positions.fill(0),
    m => m.anchor = { x: NaN, y: 0, z: 0 }, m => m.generation = ' ']) {
    const mesh = { ...makeMesh() }; mutate(mesh);
    assert.throws(() => owner.upload(mesh));
    assert.equal(g.buffers.length, 0);
  }
  if (typeof SharedArrayBuffer !== 'undefined') {
    const mesh = { ...makeMesh(), bodyLow: new Float32Array(new SharedArrayBuffer(makeMesh().bodyLow.byteLength)) };
    assert.throws(() => owner.upload(mesh), /split payload/);
    assert.equal(g.buffers.length, 0);
  }
  const handle = owner.upload(makeMesh()); owner.beginFrame();
  const count = g.buffers.length;
  for (const patch of [{ bodyCenter: { x: NaN, y: 0, z: 0 } }, { camera: { ...camera, fov: 0 } },
    { viewport: { ...viewport, width: 0 } }, { hitView: null }]) {
    assert.throws(() => owner.encode(g.encoder, handle, { camera, viewport, hitView: {}, depthView: {}, ...patch }));
    assert.equal(g.buffers.length, count);
    assert.equal(g.passes.length, 0);
  }
  owner.dispose();
  assert.throws(() => createPlanetSurfaceCellMesh({ ...base, bodySplit: 'true' }), /bodySplit/);
  assert.throws(() => createPlanetMeshSeedWGSL({ bodySplit: null }), /bodySplit/);
});

test('upload write failure destroys every partially allocated split buffer', async () => {
  const g = gpu(), owner = await createPlanetMeshSeedPass(g.device, { bodySplit: true });
  let calls = 0;
  g.device.queue.writeBuffer = () => { if (++calls === 2) throw Error('injected write failure'); };
  assert.throws(() => owner.upload(makeMesh()), /injected write failure/);
  assert.equal(g.buffers.length, 2);
  assert.ok(g.buffers.every(buffer => buffer.destroyed === 1));
  owner.dispose();
  assert.ok(g.buffers.every(buffer => buffer.destroyed === 1));
});

const validator = process.env.AIR_WGSL_VALIDATOR
  || fileURLToPath(new URL('../../../../native/target/debug/wgsl-validate.exe', import.meta.url));
test('default and body-split seed shaders pass Naga without GPU execution', { skip: !existsSync(validator) }, () => {
  for (const bodySplit of [false, true]) {
    const result = spawnSync(validator, [], { input: createPlanetMeshSeedWGSL({ bodySplit }),
      encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
  }
});
