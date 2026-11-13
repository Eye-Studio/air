import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { STATIC_SURFACE_DOMAIN_WGSL } from '../shaders/webgpu/static-surface-domain.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { buildGeographicMeshQueryFixture } from './helpers/geographic-mesh-query-fixture.mjs';
import { createStaticMeshDomain } from '../engine/render/static-mesh-domain.mjs';

// Independent F64 clipping of the exact uploaded F32 plane-domain coefficients.
export function referenceRange(row) {
  let enter = row[3], exit = row[7];
  for (let i = 0; i < 3; i++) {
    let o = 0, d = 0;
    for (let k = 0; k < 3; k++) { o += row[12 + i * 4 + k] * (row[k] - row[8 + k]); d += row[12 + i * 4 + k] * row[4 + k]; }
    if (d === 0) { if (Math.abs(o) > row[24 + i]) return null; continue; }
    const a = (-row[24 + i] - o) / d, b = (row[24 + i] - o) / d;
    enter = Math.max(enter, Math.min(a, b)); exit = Math.min(exit, Math.max(a, b));
    if (enter > exit) return null;
  }
  return [enter, exit];
}
export async function run([dawn, output]) {
  await mkdir(output);
  const rows = [], roles = [];
  for (let axis = 0; axis < 3; axis++) {
    const rotate = a => [a[axis % 3], a[(axis + 1) % 3], a[(axis + 2) % 3]];
    const add = (role, o, d, max = 20) => {
      const r = new Float32Array(28); r.set(rotate(o)); r[3] = .001; r.set(rotate(d), 4); r[7] = max;
      [[1, 0, 0], [0, 1, 0], [0, 0, 1]].forEach((v, i) => r.set(rotate(v), 12 + i * 4));
      r.set([2, 3, 4], 24); rows.push(r); roles.push(`${role}-${axis}`);
    };
    add('through', [-10, 0, 0], [1, 0, 0]); add('inside', [0, 0, 0], [1, 0, 0]);
    add('parallel-miss', [-10, 4, 0], [1, 0, 0]); add('boundary-unknown', [-10, 3, 0], [1, 0, 0]);
    add('truncated', [-10, 0, 0], [1, 0, 0], 5);
    add('diagonal', [-10, -10, 0], [Math.SQRT1_2, Math.SQRT1_2, 0], 30);
    add('tiny-direction', [-3, 0, 0], [1e-21, 1, 0], 1e22);
    add('near-boundary', [-10, 2.99999, 0], [1, 0, 0]);
  }
  const initial = rows.length, c = Math.cos(.71), s = Math.sin(.71);
  for (let i = 0; i < initial; i++) {
    const row = rows[i].slice();
    for (const offset of [0, 4, 8, 12, 16, 20]) {
      const x = row[offset], z = row[offset + 2];
      row[offset] = c * x + s * z; row[offset + 2] = -s * x + c * z;
    }
    rows.push(row); roles.push('rotated-' + roles[i]);
  }
  for (const [offset, value] of [[0, NaN], [7, Infinity], [24, 0], [12, Infinity]]) {
    const row = rows[0].slice(); row[offset] = value; rows.push(row); roles.push('invalid-' + offset);
  }
  const geographic = await buildGeographicMeshQueryFixture(await readFile(new URL('../assets/world/terrain/global/relief-10min.airdem', import.meta.url)));
  const domain = createStaticMeshDomain(geographic.renderMeshes, geographic.frame.axes);
  await writeFile(join(output, 'geographic-domain.json'), JSON.stringify(domain));
  for (let i = 0; i < 67; i++) {
    const row = new Float32Array(28); row.set(geographic.rays[i]); row.set(domain.center, 8);
    domain.axes.forEach((axis, k) => row.set(axis, 12 + k * 4)); row.set(domain.halfExtents, 24);
    rows.push(row); roles.push('geographic-' + i);
  }
  const input = Float32Array.from(rows.flatMap(r => Array.from(r)));
  const source = STATIC_SURFACE_DOMAIN_WGSL + `
struct Probe { o:vec4f,d:vec4f,c:vec4f,a:vec4f,b:vec4f,e:vec4f,h:vec4f, }
struct Result { outer:vec2f,inner:vec2f,status:vec4u, }
@group(0) @binding(0) var<storage,read> inputs:array<Probe>;
@group(0) @binding(1) var<storage,read_write> outputs:array<Result>;
@compute @workgroup_size(32) fn main(@builtin(global_invocation_id) id:vec3u) {
 if(id.x>=arrayLength(&inputs)){return;}let p=inputs[id.x];
 let r=staticSurfaceDomainRange(p.o.xyz,p.d.xyz,p.o.w,p.d.w,p.c.xyz,p.a.xyz,p.b.xyz,p.e.xyz,p.h.xyz);
 outputs[id.x]=Result(r.outer,r.inner,vec4u(r.status,1u,0u,0u));
}`;
  await writeFile(join(output, 'executed.wgsl'), source);
  await writeFile(join(output, 'input.bin'), Buffer.from(input.buffer));
  await writeFile(join(output, 'roles.json'), JSON.stringify(roles));
  const api = await import(pathToFileURL(dawn)); Object.assign(globalThis, api.globals);
  const report = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' }); assert.ok(adapter && !adapter.info.isFallbackAdapter);
    const device = await adapter.requestDevice(), buffers = [], errors = [];
    device.addEventListener('uncapturederror', e => errors.push(e.error.message));
    const timer = setTimeout(() => device.destroy(), 30000);
    try {
      const module = device.createShaderModule({ code: source });
      assert.deepEqual((await module.getCompilationInfo()).messages.filter(m => m.type === 'error'), []);
      const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'main' } });
      const buffer = (size, usage) => { const b = device.createBuffer({ size, usage }); buffers.push(b); return b; };
      const inputs = buffer(input.byteLength, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
      const outputs = buffer((rows.length + 3) * 32, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC);
      const read = buffer(outputs.size, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
      device.queue.writeBuffer(inputs, 0, input); device.queue.writeBuffer(outputs, 0, new Uint32Array(outputs.size / 4).fill(0xdeadbeef));
      const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: inputs } }, { binding: 1, resource: { buffer: outputs } }] });
      const encoder = device.createCommandEncoder(), pass = encoder.beginComputePass();
      pass.setPipeline(pipeline); pass.setBindGroup(0, group); pass.dispatchWorkgroups(Math.ceil(rows.length / 32)); pass.end();
      encoder.copyBufferToBuffer(outputs, 0, read, 0, read.size); device.queue.submit([encoder.finish()]);
      await read.mapAsync(GPUMapMode.READ); const bytes = Buffer.from(read.getMappedRange().slice(0)); read.unmap();
      await writeFile(join(output, 'output.bin'), bytes);
      const counts = [0, 0, 0];
      for (let i = 0; i < rows.length; i++) {
        const status = bytes.readUInt32LE(i * 32 + 16), exact = referenceRange(rows[i]);
        assert.ok(status <= 2); counts[status]++; assert.equal(bytes.readUInt32LE(i * 32 + 20), 1);
        if (roles[i].startsWith('invalid-')) { assert.equal(status, 0); continue; }
        if (status === 1) assert.equal(exact, null, roles[i]);
        if (status === 2) {
          assert.ok(exact); const r = [0, 1, 2, 3].map(k => bytes.readFloatLE(i * 32 + k * 4));
          assert.ok(r[0] <= exact[0] && r[1] >= exact[1], `Outer enclosure ${roles[i]}`);
          assert.ok(r[2] >= exact[0] && r[3] <= exact[1] && r[2] < r[3], `Inner enclosure ${roles[i]}`);
        }
      }
      for (let p = rows.length * 32; p < bytes.length; p += 4) assert.equal(bytes.readUInt32LE(p), 0xdeadbeef);
      assert.ok(counts.every(n => n > 0)); await device.queue.onSubmittedWorkDone(); assert.deepEqual(errors, []);
      return { counts, rows: rows.length, errors, scope: 'Sampled F32 plane-domain arithmetic only. No original geographic coverage, scalar replacement, production or FPS acceptance.' };
    } finally { await device.queue.onSubmittedWorkDone().catch(() => {}); buffers.forEach(b => b.destroy()); device.destroy(); clearTimeout(timer); }
  });
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2)); return report;
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  run(process.argv.slice(2)).then(r => console.log(JSON.stringify(r))).catch(e => { console.error(e); process.exitCode = 1; });
