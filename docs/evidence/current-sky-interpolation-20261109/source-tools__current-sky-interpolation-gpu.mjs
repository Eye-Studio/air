import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildCurrentSkyInterpolationFixture, summarizeCurrentSkyInterpolation, unpackCurrentSkyRadiance } from './helpers/current-sky-interpolation-fixture.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { buildPointSkyQueryGraph } from '../shaders/webgpu/point-sky-query-graph.mjs';
import { buildDiagnosticPointSkyRayGraph } from '../shaders/webgpu/point-sky-ray-query-graph.mjs';
import { assembleBodyQueryModule } from '../shaders/webgpu/body-query-stage.mjs';
import { createPhaseFactoredSkyConsumerWGSL } from '../shaders/webgpu/phase-factored-sky-field.mjs';
import { createDiffuseSkyFieldWGSL } from '../shaders/webgpu/diffuse-sky-field.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';

const sha = data => createHash('sha256').update(data).digest('hex');
const layout = (binding, type, minBindingSize = 16) => ({ binding, visibility: 4, buffer: { type, minBindingSize } });
export async function buildCurrentSkyPrograms() {
  const h = await loadRayTransport('glass'), selector = h.window.EngineWgslModuleSelector;
  const canonical = h.manifest.buildRayPassWGSL(h.ray, 'indirect', { maxSpheres: 1,
    worldGeometry: true, globalRelief: true, primaryWater: false, orbitalGeometry: false,
    cloudTransport: false, lineLighting: false, pruneStageFunctions: false });
  const sceneLayout = { entries: [layout(0, 'uniform', 512), layout(16, 'read-only-storage', 512), layout(18, 'read-only-storage', 512)] };
  const table = buildPointSkyQueryGraph({ canonical, selector, sceneLayout });
  const samples = buildDiagnosticPointSkyRayGraph({ canonical, selector, sceneLayout });
  const factored = createPhaseFactoredSkyConsumerWGSL({ canonical, functionRange: selector.functionRange,
    selectStageModuleSource: selector.selectStageModuleSource });
  const phase = selector.functionRange(factored, 'diffuseSkyPhaseCoefficient').text;
  const inspect = assembleBodyQueryModule(canonical, selector, [sceneLayout, { entries: [
    layout(10, 'read-only-storage', 32), layout(11, 'storage', 32), layout(13, 'uniform', 64),
    ...[12, 15].map(binding => ({ binding, visibility: 4, texture: { sampleType: 'unfilterable-float' } })),
  ] }, { entries: [] }], phase + createDiffuseSkyFieldWGSL() + `
struct InterpolationConfig { origin:vec4f, east:vec4f, up:vec4f, north:vec4f }
struct InterpolationRay { origin:vec4f, direction:vec4f }
@group(1) @binding(10) var<storage,read> interpolationRays:array<InterpolationRay>;
@group(1) @binding(11) var<storage,read_write> interpolationOutput:array<vec4f>;
@group(1) @binding(12) var interpolationTable:texture_2d<f32>;
@group(1) @binding(13) var<uniform> interpolationConfig:InterpolationConfig;
@group(1) @binding(15) var interpolationReference:texture_2d<f32>;
@compute @workgroup_size(64) fn inspectInterpolationMain(@builtin(global_invocation_id) id:vec3u) {
  if(id.x>=arrayLength(&interpolationRays)||2u*id.x+1u>=arrayLength(&interpolationOutput)){return;}
  let raw=interpolationRays[id.x].direction.xyz;
  let rd=normalize(raw/max(max(abs(raw.x),abs(raw.y)),abs(raw.z)));
  let phase=diffuseSkyPhaseCoefficient(rd);
  let reference=textureLoad(interpolationReference,vec2i(i32(id.x%32u),i32(id.x/32u)),0);
  let eligible=dot(rd,interpolationConfig.up.xyz)>=0.0;
  var lookup=reference.rgb;
  if(eligible){lookup=diffuseSkyFieldSample(interpolationTable,rd,interpolationConfig.east.xyz,interpolationConfig.up.xyz,interpolationConfig.north.xyz);}
  interpolationOutput[2u*id.x]=vec4f(reference.rgb*phase,reference.a);
  interpolationOutput[2u*id.x+1u]=vec4f(lookup*phase,select(2.0,1.0,eligible));
}
`, 'inspectInterpolationMain', []);
  return { table, samples, inspect };
}

export async function run(args) {
  assert.equal(args.length, 2); const [dawn, output] = args;
  assert.ok(args.every(isAbsolute)); await mkdir(output);
  const pins = {}, save = async (name, data) => {
    const bytes = typeof data === 'string' ? Buffer.from(data) : Buffer.from(data);
    await writeFile(join(output, name), bytes, { flag: 'wx' }); pins[name] = { bytes: bytes.length, sha256: sha(bytes) };
  };
  const fixture = await buildCurrentSkyInterpolationFixture(), programs = await buildCurrentSkyPrograms();
  await save('fixture.json', JSON.stringify(fixture.metadata));
  for (const name of ['terrain', 'relief']) await save(name + '.bin', Buffer.from(fixture.scene[name].buffer));
  await save('frames.bin', Buffer.concat(fixture.frames.map(f => Buffer.from(f.buffer))));
  await save('config.bin', Buffer.from(fixture.config.buffer)); await save('rays.bin', Buffer.from(fixture.rays.buffer));
  for (const name of ['table', 'samples']) {
    await save(name + '-manifest.json', JSON.stringify(programs[name].manifest));
    for (const stage of programs[name].stages) await save(name + '-' + stage.id + '.wgsl', stage.code);
  }
  await save('inspect.wgsl', programs.inspect.code);
  for (const path of ['tools/current-sky-interpolation-gpu.mjs', 'tools/helpers/current-sky-interpolation-fixture.mjs',
    'tools/helpers/current-earth-surface-fixture.mjs', 'shaders/webgpu/point-sky-ray-query-graph.mjs',
    'shaders/webgpu/point-sky-query-graph.mjs', 'shaders/webgpu/phase-factored-sky-field.mjs']) {
    await save('source-' + path.replaceAll('/', '__'), await readFile(new URL('../' + path, import.meta.url)));
  }
  const api = await import(pathToFileURL(dawn).href); Object.assign(globalThis, api.globals);
  const result = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' });
    assert.ok(adapter && !adapter.info.isFallbackAdapter);
    const device = await adapter.requestDevice(), owned = [], errors = [], compiles = [];
    let closing = false, scoped = false;
    const listener = event => errors.push(String(event.error.message)); device.addEventListener('uncapturederror', listener);
    const lost = device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(String(info.message)); });
    const own = value => (owned.push(value), value);
    const buffer = (data, usage) => { const b = own(device.createBuffer({ size: typeof data === 'number' ? data : data.byteLength, usage }));
      if (typeof data !== 'number') device.queue.writeBuffer(b, 0, data); return b; };
    const storage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
    try {
      device.pushErrorScope('validation'); scoped = true;
      const common = { scene: buffer(fixture.frames[0], GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST),
        terrain: buffer(fixture.scene.terrain, storage), relief: buffer(fixture.scene.relief, storage),
        config: buffer(fixture.config, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST), diagnosticRays: buffer(fixture.rays, storage) };
      const poison = buffer(new Uint32Array(2048 * 12).fill(0x7fc0a111), GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST);
      const cache = new Map();
      const prepare = async (stage, resources) => {
        const layouts = stage.bindGroups.map(d => device.createBindGroupLayout(d));
        const key = sha(stage.code + stage.entryPoint + JSON.stringify(stage.bindGroups));
        let pipeline = cache.get(key); const start = performance.now(), cacheHit = !!pipeline;
        await writeFile(join(output, 'progress.json'), JSON.stringify({ stage: stage.id ?? 'inspect', state: 'preparing' }));
        if (!pipeline) {
          const module = device.createShaderModule({ code: stage.code });
          assert.deepEqual((await module.getCompilationInfo()).messages.filter(m => m.type === 'error'), []);
          pipeline = await device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: layouts }),
            compute: { module, entryPoint: stage.entryPoint } }); cache.set(key, pipeline);
        }
        compiles.push({ id: stage.id ?? 'inspect', ms: performance.now() - start, cacheHit });
        const groups = layouts.map((layout, g) => device.createBindGroup({ layout, entries: stage.bindGroups[g].entries.map(({ binding }) => {
          const role = stage.resources[`${g}:${binding}`], resource = resources[role]; assert.ok(resource, role);
          return { binding, resource: ['output', 'tableView', 'referenceView'].includes(role) ? resource : { buffer: resource } };
        }) }));
        return { stage, pipeline, groups };
      };
      const prepareGraph = async (graph, size) => {
        const count = size[0] * size[1], resources = { ...common };
        for (const [prefix, slots] of [['first', count], ['volume', count * 12]]) {
          resources[prefix + 'Queries'] = buffer(slots * 32, storage);
          resources[prefix + 'Results'] = buffer(slots * 4, storage);
          resources[prefix + 'Ready'] = buffer(slots * 4, storage);
          resources[prefix + 'Admission'] = buffer(new Uint32Array([slots, 17, ...size]), GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
        }
        const texture = own(device.createTexture({ size, format: 'rgba32float', usage: GPUTextureUsage.STORAGE_BINDING
          | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST }));
        resources.output = texture.createView();
        const stages = []; for (const stage of graph.stages) stages.push(await prepare(stage, resources));
        return { stages, resources, texture, size, count };
      };
      const table = await prepareGraph(programs.table, [64, 32]), samples = await prepareGraph(programs.samples, [32, 32]);
      const outputBuffer = buffer(1024 * 32, storage);
      const inspect = await prepare({ ...programs.inspect, resources: { '0:0': 'scene', '1:10': 'diagnosticRays',
        '1:11': 'inspection', '1:12': 'tableView', '1:13': 'config', '1:15': 'referenceView' } },
      { ...common, inspection: outputBuffer, tableView: table.resources.output, referenceView: samples.resources.output });
      const outputRead = buffer(fixture.frames.length * 1024 * 32, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
      const tableRead = buffer(fixture.frames.length * 2048 * 16, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
      const blackRead = buffer(1024 * 32, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
      const encodeGraph = (encoder, graph) => {
        for (const prefix of ['first', 'volume']) {
          encoder.clearBuffer(graph.resources[prefix + 'Ready']);
          encoder.copyBufferToBuffer(poison, 0, graph.resources[prefix + 'Results'], 0, graph.count * (prefix === 'first' ? 1 : 12) * 4);
        }
        encoder.copyBufferToTexture({ buffer: poison, bytesPerRow: graph.size[0] * 16 }, { texture: graph.texture }, graph.size);
        for (const { stage, pipeline, groups } of graph.stages) {
          const pass = encoder.beginComputePass(); pass.setPipeline(pipeline); groups.forEach((group, g) => pass.setBindGroup(g, group));
          pass.dispatchWorkgroups(Math.ceil(graph.count * (stage.id === 'volumeRoot' ? 12 : 1) / 64)); pass.end();
        }
      };
      const encodeCase = async (frame, target, offset, tableOffset = null) => {
        device.queue.writeBuffer(common.scene, 0, frame);
        const encoder = device.createCommandEncoder(); encodeGraph(encoder, table); encodeGraph(encoder, samples);
        encoder.copyBufferToBuffer(poison, 0, outputBuffer, 0, 1024 * 32);
        const pass = encoder.beginComputePass(); pass.setPipeline(inspect.pipeline);
        inspect.groups.forEach((group, g) => pass.setBindGroup(g, group)); pass.dispatchWorkgroups(16); pass.end();
        encoder.copyBufferToBuffer(outputBuffer, 0, target, offset, 1024 * 32);
        if (tableOffset !== null) encoder.copyTextureToBuffer({ texture: table.texture },
          { buffer: tableRead, offset: tableOffset, bytesPerRow: 1024 }, table.size);
        device.queue.submit([encoder.finish()]); await device.queue.onSubmittedWorkDone();
      };
      for (const [index, frame] of fixture.frames.entries()) await encodeCase(frame, outputRead, index * 1024 * 32, index * 2048 * 16);
      const blackFrame = fixture.frames[0].slice(); blackFrame[46] = 0;
      await save('black-control-frame.bin', Buffer.from(blackFrame.buffer));
      await encodeCase(blackFrame, blackRead, 0);
      const read = async b => { await b.mapAsync(GPUMapMode.READ); try { return Buffer.from(b.getMappedRange().slice(0)); } finally { b.unmap(); } };
      const outputBytes = await read(outputRead), tableBytes = await read(tableRead), blackBytes = await read(blackRead);
      await save('paired-radiance.bin', outputBytes); await save('tables.bin', tableBytes);
      await save('black-control.bin', blackBytes);
      for (let i = 0; i < tableBytes.length; i += 4) {
        const value = tableBytes.readFloatLE(i); assert.ok(Number.isFinite(value)); if (i % 16 === 12) assert.equal(value, 1);
      }
      const { exact, lookup } = unpackCurrentSkyRadiance(outputBytes);
      const black = unpackCurrentSkyRadiance(blackBytes);
      const blackSummary = summarizeCurrentSkyInterpolation({ ...fixture.metadata, sunCases: fixture.metadata.sunCases.slice(0, 1) }, black.exact, black.lookup);
      assert.equal(blackSummary.qualificationPassed, false, 'All-black rendering must not qualify');
      assert.equal(await device.popErrorScope(), null); scoped = false; assert.deepEqual(errors, []);
      return { executionPassed: true, errors, compiles, blackControlRejected: !blackSummary.qualificationPassed,
        blackSummary, ...summarizeCurrentSkyInterpolation(fixture.metadata, exact, lookup),
        scope: 'Current coherent ETOPO world, source-derived split exact reference vs interpolated phase-free table. No fresh monolithic reference, point/cloud/twilight/continuous volume, ordinary scene FPS or default activation.' };
    } finally {
      try { await device.queue.onSubmittedWorkDone(); } finally {
        try { if (scoped) await device.popErrorScope(); } finally { for (const resource of owned.reverse()) resource.destroy();
          closing = true; device.destroy(); await lost; device.removeEventListener('uncapturederror', listener); }
      }
    }
  });
  await save('report.json', JSON.stringify({ ...result, pins }, null, 2));
  console.log(JSON.stringify({ executionPassed: result.executionPassed, qualificationPassed: result.qualificationPassed,
    failedCases: result.cases.filter(c => !c.passed).map(({ elevation, azimuth }) => ({ elevation, azimuth })) }));
  assert.equal(result.qualificationPassed, true, 'Sky interpolation qualification failed; report retained');
  return result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await run(process.argv.slice(2));
