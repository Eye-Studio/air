import test from 'node:test';
import assert from 'node:assert/strict';
import { createRebasedStaticSurface } from '../rhi/rebased-static-surface.mjs';
import { RAY_ALIGNED_TRIANGLE_CANDIDATE as triangleSource } from '../tools/helpers/ray-aligned-triangle-candidate.mjs';

const geometry = () => ({ anchor: [1e12, 0, 0], queryOrigin: [1e12, 0, 0], axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  meshes: [{ positions: new Float64Array([-1, -1, 4, 1, -1, 4, 0, 1, 4]),
    normals: new Float32Array([0, 0, -1, 0, 0, -1, 0, 0, -1]), uvs: new Float32Array(6), indices: new Uint32Array([0, 1, 2]), materialIndex: 0 }] });
function fixture() {
  const buffers = [], writes = []; let fence = Promise.resolve(), renderFailure = false;
  const device = { limits: {},
    queue: { writeBuffer: (buffer, offset, data) => writes.push({ buffer, data: data.slice() }), onSubmittedWorkDone: () => fence },
    createBindGroupLayout: d => d, createPipelineLayout: d => d, createBindGroup: d => d,
    createShaderModule: () => ({ getCompilationInfo: async () => ({ messages: [] }) }),
    createComputePipelineAsync: async d => d,
    createRenderPipelineAsync: async d => { if (renderFailure) throw Error('raster compile failed'); return d; },
    createBuffer: d => { const b = { ...d, dead: 0, destroy() { this.dead++; } }; buffers.push(b); return b; }
  };
  const pass = { setPipeline() {}, setBindGroup() {}, dispatchWorkgroups() {}, end() {} };
  const encoder = () => ({ beginComputePass: () => pass });
  return { device, buffers, writes, encoder, setFence: p => { fence = p; }, failRaster: () => { renderFailure = true; } };
}
Object.assign(globalThis, { GPUBufferUsage: { STORAGE: 128, COPY_DST: 8, UNIFORM: 64 } });
const options = () => ({ geometry: geometry(), materials: [{ colorView: {}, sampler: {} }], triangleSource });

test('paired ray-plane capability is explicit and rejects invalid policy before allocation',async()=>{
  const f=fixture();
  await assert.rejects(createRebasedStaticSurface(f.device,{...options(),rayPlaneDepth:true}),/planetary/);
  await assert.rejects(createRebasedStaticSurface(f.device,{...options(),planetMaterial:1}),/capabilities/);
  assert.equal(f.buffers.length,0);
  const surface=await createRebasedStaticSurface(f.device,{...options(),planetMaterial:true,rayPlaneDepth:true});
  await surface.dispose();assert.ok(f.buffers.every(b=>b.dead===1));
});

test('paired owner snapshots before await and guards actual encoder submission', async () => {
  const f = fixture(), args = options(), promise = createRebasedStaticSurface(f.device, args);
  args.geometry.meshes[0].positions.fill(999); args.geometry.meshes[0].indices.fill(2);
  const surface = await promise;
  assert.equal(surface.meshCount, 1); assert.ok(Object.isFrozen(surface.frame));
  assert.equal(surface.domain.vertexCount, 3);
  assert.equal(surface.domain.scalarReplacementCertified, false);
  assert.ok(f.writes.every(w => !Array.from(w.data).includes(999)));
  const encoder = f.encoder(), query = { rays: { size: 32 }, results: { size: 64 }, count: 1 };
  assert.throws(() => surface.encodeQueries(encoder, query), /Begin/);
  surface.beginFrame(); surface.encodeQueries(encoder, query);
  assert.throws(() => surface.beginFrame(), /Submit or discard/);
  assert.throws(() => surface.afterSubmit(f.encoder()), /mismatch/);
  await assert.rejects(surface.dispose(), /Submit or discard/);
  surface.afterSubmit(encoder);
  let release; f.setFence(new Promise(resolve => { release = resolve; }));
  const disposal = surface.dispose(); await Promise.resolve();
  assert.ok(f.buffers.every(b => b.dead === 0));
  release(); await disposal; assert.ok(f.buffers.every(b => b.dead === 1));
  await surface.dispose(); assert.ok(f.buffers.every(b => b.dead === 1));
});

test('compile rollback fences query uploads before retiring them', async () => {
  const f = fixture(); f.failRaster();
  await assert.rejects(createRebasedStaticSurface(f.device, options()), /raster compile failed/);
  assert.ok(f.buffers.length > 0 && f.buffers.every(b => b.dead === 1));
});

test('failed fence does not authorize raster or query destruction and permits retry', async () => {
  const f = fixture(), surface = await createRebasedStaticSurface(f.device, options());
  f.setFence(Promise.reject(Error('queue fence failed')));
  await assert.rejects(surface.dispose(), /queue fence failed/);
  assert.ok(f.buffers.every(b => b.dead === 0));
  assert.throws(() => surface.beginFrame(), /disposed/);
  f.setFence(Promise.resolve()); await surface.dispose(); assert.ok(f.buffers.every(b => b.dead === 1));
});

test('material and draw admission reject before GPU uploads', async () => {
  const f = fixture();
  await assert.rejects(createRebasedStaticSurface(f.device, { ...options(), materials: [] }), /material/);
  await assert.rejects(createRebasedStaticSurface(f.device, { ...options(), materials: new Array(1) }), /material/);
  await assert.rejects(createRebasedStaticSurface(f.device, { ...options(), maxDraws: 0 }), /budget/);
  assert.equal(f.buffers.length, 0);
});
