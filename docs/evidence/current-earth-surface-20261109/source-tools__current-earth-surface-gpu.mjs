import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildCurrentEarthSurfaceFixture } from './helpers/current-earth-surface-fixture.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { assembleBodyQueryModule } from '../shaders/webgpu/body-query-stage.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const layout = (binding, type, minBindingSize) => ({ binding, visibility: 4, buffer: { type, minBindingSize } });
export function summarizeCurrentEarthSurfaceResults(metadata, records) {
  assert.equal(records.resident.length, metadata.rays.length);
  assert.equal(records.absent.length, metadata.rays.length);
  const mismatches = records.resident.filter((r, i) => {
    const ray = metadata.rays[i];
    assert.equal(r.receiver, ray.receiver); assert.equal(r.index, ray.index);
    assert.equal(r.cpuResidentDistance, ray.cpuResidentDistance);
    return (r.terrain > 0) !== (ray.cpuResidentDistance > 0)
      || r.terrain > 0 && Math.abs(r.terrain - ray.cpuResidentDistance) > .002 + 3e-6 * ray.cpuResidentDistance;
  });
  const absentPassed = records.absent.every(r => r.terrain < 0 && r.masked === 0);
  const below = records.resident.filter(r => r.receiver === 'control:below-near-floor' && r.index === 0);
  const replacementPassed = below.length === 1 && below[0].masked === 1
    && Math.abs(below[0].body - 1) < .002 && Math.abs(below[0].terrain - 1) < .002
    && below[0].background > .01 && Math.abs(below[0].background - below[0].body) > .002;
  return { acceptancePassed: mismatches.length === 0 && absentPassed && replacementPassed,
    residentReferencePassed: mismatches.length === 0, absentPassed, replacementPassed, mismatches };
}
export async function buildCurrentEarthSurfaceProgram() {
  const h = await loadRayTransport('glass'), selector = h.window.EngineWgslModuleSelector;
  const canonical = h.manifest.buildRayPassWGSL(h.ray, 'indirect', {
    maxSpheres: 1, worldGeometry: true, globalRelief: true, orbitalGeometry: false,
    primaryWater: false, cloudTransport: false, lineLighting: false, pruneStageFunctions: false,
  });
  const program = assembleBodyQueryModule(canonical, selector, [
    { entries: [layout(0, 'uniform', 512), layout(16, 'read-only-storage', 512), layout(18, 'read-only-storage', 512)] },
    { entries: [layout(10, 'read-only-storage', 32), layout(11, 'storage', 32)] }, { entries: [] },
  ], `
struct SurfaceRay { origin:vec4f, direction:vec4f }
@group(1) @binding(10) var<storage,read> surfaceRays:array<SurfaceRay>;
@group(1) @binding(11) var<storage,read_write> surfaceResults:array<vec4f>;
@compute @workgroup_size(32) fn currentEarthSurfaceMain(@builtin(global_invocation_id) id:vec3u) {
  if(id.x>=arrayLength(&surfaceRays)||2u*id.x+1u>=arrayLength(&surfaceResults)){return;}
  let ro=surfaceRays[id.x].origin.xyz;
  let rd=normalize(surfaceRays[id.x].direction.xyz);
  let background=intersectGlobalReliefDistance(ro,rd,0.01,1.0e12);
  let masked=background>0.01 && gravityBodySphereRootMasked(ro,rd,background);
  let resident=intersectTerrainPatch(ro,rd,terrainExplicitRayMinT(ro),1.0e12).x;
  surfaceResults[2u*id.x]=vec4f(intersectGravityBody(ro,rd),resident,background,select(0.0,1.0,masked));
  surfaceResults[2u*id.x+1u]=vec4f(globalReliefField(ro),globalReliefRadialAltitude(ro),terrainExplicitRayMinT(ro),1.0);
}
`, 'currentEarthSurfaceMain', []);
  for (const name of ['intersectGravityBody', 'intersectGravityBodyDistanceHit', 'gravityBodySphereRootMasked', 'intersectTerrainPatch']) {
    assert.equal(selector.functionRange(program.code, name).text, selector.functionRange(canonical, name).text, name);
  }
  return program;
}

export async function run(args) {
  assert.equal(args.length, 2); const [dawn, output] = args;
  assert.ok(args.every(isAbsolute)); await mkdir(output);
  const pins = {}, save = async (name, data) => {
    const bytes = typeof data === 'string' ? Buffer.from(data) : Buffer.from(data);
    await writeFile(join(output, name), bytes, { flag: 'wx' });
    pins[name] = { bytes: bytes.length, sha256: sha(bytes) };
  };
  const fixture = await buildCurrentEarthSurfaceFixture(), program = await buildCurrentEarthSurfaceProgram();
  await save('fixture.json', JSON.stringify(fixture.metadata, null, 2));
  await save('surface.wgsl', program.code);
  for (const name of ['frame', 'terrain', 'relief', 'packedRays']) await save(name + '.bin', Buffer.from(fixture[name].buffer));
  for (const path of ['tools/current-earth-surface-gpu.mjs', 'tools/helpers/current-earth-surface-fixture.mjs',
    'engine/terrain/relief-terrain-patch.mjs', 'shaders/webgpu/ray-intersections.js', 'rhi/webgpu-uniforms.js']) {
    await save('source-' + path.replaceAll('/', '__'), await readFile(new URL('../' + path, import.meta.url)));
  }
  const api = await import(pathToFileURL(dawn).href); Object.assign(globalThis, api.globals);
  const report = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' });
    assert.ok(adapter && !adapter.info.isFallbackAdapter);
    const device = await adapter.requestDevice(), owned = [], errors = [];
    let closing = false, scoped = false;
    const listener = event => errors.push(String(event.error.message));
    device.addEventListener('uncapturederror', listener);
    const lost = device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(String(info.message)); });
    const buffer = (data, usage) => {
      const b = device.createBuffer({ size: typeof data === 'number' ? data : data.byteLength, usage }); owned.push(b);
      if (typeof data !== 'number') device.queue.writeBuffer(b, 0, data); return b;
    };
    try {
      device.pushErrorScope('validation'); scoped = true;
      const module = device.createShaderModule({ code: program.code });
      assert.deepEqual((await module.getCompilationInfo()).messages.filter(m => m.type === 'error'), []);
      const layouts = program.bindGroups.map(d => device.createBindGroupLayout(d));
      const started = performance.now();
      const pipeline = await device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: layouts }),
        compute: { module, entryPoint: program.entryPoint } });
      const pipelineMs = performance.now() - started;
      const byteCount = fixture.metadata.rays.length * 32;
      const storageUsage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST;
      const inputs = new Map([
        ['0:0', buffer(fixture.frame, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST)],
        ['0:16', buffer(fixture.terrain, storageUsage)], ['0:18', buffer(fixture.relief, storageUsage)],
        ['1:10', buffer(fixture.packedRays, storageUsage)],
        ['1:11', buffer(byteCount, storageUsage | GPUBufferUsage.COPY_SRC)],
      ]);
      const absent = buffer(new Float32Array(128), storageUsage);
      const read = buffer(byteCount, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST), records = {};
      const poison = new Float32Array(byteCount / 4).fill(NaN);
      for (const mode of ['resident', 'absent']) {
        device.queue.writeBuffer(inputs.get('1:11'), 0, poison);
        const groups = layouts.map((layout, g) => device.createBindGroup({ layout,
          entries: program.bindGroups[g].entries.map(({ binding }) => ({ binding,
            resource: { buffer: mode === 'absent' && g === 0 && binding === 16 ? absent : inputs.get(`${g}:${binding}`) } })) }));
        const encoder = device.createCommandEncoder(), pass = encoder.beginComputePass();
        pass.setPipeline(pipeline); groups.forEach((group, g) => pass.setBindGroup(g, group));
        pass.dispatchWorkgroups(Math.ceil(fixture.metadata.rays.length / 32)); pass.end();
        encoder.copyBufferToBuffer(inputs.get('1:11'), 0, read, 0, byteCount);
        device.queue.submit([encoder.finish()]); await device.queue.onSubmittedWorkDone();
        await read.mapAsync(GPUMapMode.READ); let bytes;
        try { bytes = Buffer.from(read.getMappedRange().slice(0)); } finally { read.unmap(); }
        await save(mode + '.bin', bytes);
        records[mode] = fixture.metadata.rays.map((ray, i) => {
          const values = Array.from({ length: 8 }, (_, j) => bytes.readFloatLE(i * 32 + j * 4));
          assert.ok(values.every(Number.isFinite)); assert.equal(values[7], 1);
          const [body, terrain, background, masked, field, radial, minT] = values;
          const usableBackground = background > .01 && masked === 0 ? background : -1;
          const usableTerrain = terrain > minT ? terrain : -1;
          const expected = usableBackground < 0 ? usableTerrain : usableTerrain < 0 ? usableBackground : Math.min(usableTerrain, usableBackground);
          assert.ok(Math.abs(body - expected) < 1e-3, `${mode}:${i} composed root differs`);
          return { receiver: ray.receiver, index: ray.index, body, terrain, background, masked, field, radial, minT,
            cpuResidentDistance: ray.cpuResidentDistance };
        });
      }
      assert.equal(await device.popErrorScope(), null); scoped = false; assert.deepEqual(errors, []);
      return { executionPassed: true, ...summarizeCurrentEarthSurfaceResults(fixture.metadata, records),
        errors, pipelineMs, records, adapter: adapter.info.description,
        scope: 'Actual shared boot terrain and canonical composed body roots. No house props/actor visibility, atmospheric integral, whole-scene FPS or native/browser runtime acceptance.' };
    } finally {
      try { await device.queue.onSubmittedWorkDone(); }
      finally { try { if (scoped) await device.popErrorScope(); }
        finally { for (const b of owned.reverse()) b.destroy(); closing = true; device.destroy(); await lost;
          device.removeEventListener('uncapturederror', listener); } }
    }
  });
  await save('report.json', JSON.stringify({ ...report, pins }, null, 2));
  console.log(JSON.stringify({ executionPassed: report.executionPassed, residentReferencePassed: report.residentReferencePassed,
    acceptancePassed: report.acceptancePassed, absentPassed: report.absentPassed, replacementPassed: report.replacementPassed,
    mismatches: report.mismatches.length, pipelineMs: report.pipelineMs }));
  assert.equal(report.acceptancePassed, true, 'Composed Earth surface acceptance failed; raw report retained');
  return report;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await run(process.argv.slice(2));
