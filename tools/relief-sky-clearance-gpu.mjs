import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildReliefSkyClearanceFixture } from './helpers/relief-sky-clearance-fixture.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { assembleBodyQueryModule } from '../shaders/webgpu/body-query-stage.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const storage = (binding, type, minBindingSize) => ({ binding, visibility: 4, buffer: { type, minBindingSize } });

/** Source selection only; no root tracing or atmosphere integration. */
export async function buildReliefSkyClearanceProgram() {
  const h = await loadRayTransport('glass');
  const selector = h.window.EngineWgslModuleSelector;
  const canonical = h.manifest.buildRayPassWGSL(h.ray, 'indirect', {
    maxSpheres: 1, worldGeometry: true, globalRelief: true, orbitalGeometry: false,
    primaryWater: false, cloudTransport: false, lineLighting: false, pruneStageFunctions: false,
  });
  const program = assembleBodyQueryModule(canonical, selector, [
    { entries: [storage(0, 'uniform', 512), storage(16, 'read-only-storage', 512), storage(18, 'read-only-storage', 512)] },
    { entries: [storage(10, 'read-only-storage', 16), storage(11, 'storage', 16)] }, { entries: [] },
  ], `
@group(1) @binding(10) var<storage,read> clearancePositions:array<vec4f>;
@group(1) @binding(11) var<storage,read_write> clearanceOutput:array<vec4f>;
@compute @workgroup_size(32) fn reliefSkyClearanceMain(@builtin(global_invocation_id) id:vec3u) {
  if(id.x>=arrayLength(&clearancePositions)||id.x>=arrayLength(&clearanceOutput)){return;}
  let pos=clearancePositions[id.x].xyz;
  let field=globalReliefField(pos);
  let radial=globalReliefRadialAltitude(pos);
  clearanceOutput[id.x]=vec4f(field,radial,radial-field,1.0);
}
`, 'reliefSkyClearanceMain', []);
  assert.ok(!/\bfn\s+(?:intersectGravityBody|integrate\w*Atmosphere\w*|globalReliefTrace\w*)\s*\(/.test(program.code));
  return program;
}

export async function run(args) {
  assert.equal(args.length, 2, 'Expected dawnABS outputABS');
  const [dawn, output] = args;
  assert.ok([dawn, output].every(p => typeof p === 'string' && isAbsolute(p)));
  await mkdir(output);
  const pins = {};
  const save = async (name, input) => {
    const bytes = typeof input === 'string' ? Buffer.from(input) : Buffer.from(input);
    await writeFile(join(output, name), bytes, { flag: 'wx' });
    pins[name] = { bytes: bytes.length, sha256: sha(bytes) };
  };
  const fixture = await buildReliefSkyClearanceFixture();
  const program = await buildReliefSkyClearanceProgram();
  await save('clearance.wgsl', program.code);
  await save('fixture.json', JSON.stringify(fixture.metadata, null, 2));
  await save('frame.bin', Buffer.from(fixture.frame.buffer));
  await save('positions.bin', Buffer.from(fixture.positions.buffer));
  const residentTerrain = new Float32Array(128);
  await save('resident-terrain.bin', Buffer.from(residentTerrain.buffer));
  await save('source-reference.json', JSON.stringify({ ...fixture.metadata.sourceReferences,
    residentTerrain: 'Explicitly empty 512B; no mixed-frame resident terrain substitution',
    bindGroups: program.bindGroups }, null, 2));
  for (const path of ['tools/relief-sky-clearance-gpu.mjs', 'tools/helpers/relief-sky-clearance-fixture.mjs',
    'tools/helpers/sky-field-domain-fixture.mjs', 'tools/scene-sky-bake-gpu.mjs',
    'shaders/webgpu/global-relief.js', 'shaders/webgpu/body-query-stage.mjs']) {
    await save('source-' + path.replaceAll('/', '__'), await readFile(new URL('../' + path, import.meta.url)));
  }
  const api = await import(pathToFileURL(dawn).href);
  Object.assign(globalThis, api.globals);
  const result = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' });
    assert.ok(adapter && !adapter.info.isFallbackAdapter);
    const device = await adapter.requestDevice();
    const owned = [], errors = [];
    let closing = false, scoped = false;
    const listener = event => errors.push(String(event.error.message));
    device.addEventListener('uncapturederror', listener);
    const lost = device.lost.then(info => {
      if (!closing || info.reason !== 'destroyed') errors.push(String(info.message));
    });
    const buffer = (input, usage) => {
      const b = device.createBuffer({ size: typeof input === 'number' ? input : input.byteLength, usage });
      owned.push(b);
      if (typeof input !== 'number') device.queue.writeBuffer(b, 0, input);
      return b;
    };
    try {
      device.pushErrorScope('validation'); scoped = true;
      const module = device.createShaderModule({ code: program.code });
      assert.deepEqual((await module.getCompilationInfo()).messages.filter(m => m.type === 'error'), []);
      const layouts = program.bindGroups.map(desc => device.createBindGroupLayout(desc));
      const pipeline = await device.createComputePipelineAsync({
        layout: device.createPipelineLayout({ bindGroupLayouts: layouts }),
        compute: { module, entryPoint: program.entryPoint },
      });
      const read = buffer(fixture.positions.byteLength, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
      const resources = new Map([
        ['0:0', buffer(fixture.frame, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST)],
        ['0:16', buffer(residentTerrain, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST)],
        ['0:18', buffer(fixture.relief, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST)],
        ['1:10', buffer(fixture.positions, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST)],
        ['1:11', buffer(new Float32Array(fixture.positions.length).fill(NaN),
          GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC)],
      ]);
      const groups = layouts.map((layout, g) => device.createBindGroup({ layout,
        entries: program.bindGroups[g].entries.map(({ binding }) => {
          const b = resources.get(`${g}:${binding}`); assert.ok(b);
          return { binding, resource: { buffer: b } };
        }) }));
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass(); pass.setPipeline(pipeline);
      groups.forEach((group, g) => pass.setBindGroup(g, group));
      pass.dispatchWorkgroups(Math.ceil(fixture.metadata.pointCount / 32)); pass.end();
      encoder.copyBufferToBuffer(resources.get('1:11'), 0, read, 0, fixture.positions.byteLength);
      device.queue.submit([encoder.finish()]);
      await device.queue.onSubmittedWorkDone();
      await read.mapAsync(GPUMapMode.READ);
      let bytes;
      try { bytes = Buffer.from(read.getMappedRange().slice(0)); } finally { read.unmap(); }
      await save('readback.bin', bytes);
      const values = new Float32Array(bytes.buffer, bytes.byteOffset, fixture.positions.length);
      const points = fixture.metadata.points.map((point, i) => {
        const [field, radialAltitude, sampledHeight, alpha] = values.slice(i * 4, i * 4 + 4);
        assert.ok([field, radialAltitude, sampledHeight].every(Number.isFinite), point.name);
        assert.equal(alpha, 1, point.name);
        return { ...point, field, radialAltitude, sampledHeight, capturedReliefAboveOrOn: field >= 0 };
      });
      const validationError = await device.popErrorScope(); scoped = false;
      assert.equal(validationError, null);
      assert.deepEqual(errors, []);
      return { executionPassed: true, pointCount: points.length, points,
        adapter: { description: adapter.info.description, vendor: adapter.info.vendor, architecture: adapter.info.architecture },
        errors, scope: 'D3D12 canonical captured-relief point field only. Negative fields are diagnostic results, not failures. No roots, atmosphere integral, sky reuse admission, scene image, native parity or performance qualification.' };
    } finally {
      try { await device.queue.onSubmittedWorkDone(); }
      finally {
        try { if (scoped) await device.popErrorScope(); }
        finally {
          for (const resource of owned.reverse()) resource.destroy();
          closing = true; device.destroy(); await lost;
          device.removeEventListener('uncapturederror', listener);
        }
      }
    }
  });
  await save('report.json', JSON.stringify({ ...result, pins }, null, 2));
  console.log(JSON.stringify({ executionPassed: result.executionPassed, pointCount: result.pointCount,
    negativeFields: result.points.filter(p => p.field < 0).map(p => p.name), scope: result.scope }));
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await run(process.argv.slice(2));
