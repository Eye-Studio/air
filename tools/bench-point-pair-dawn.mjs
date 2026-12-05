import { readFile, writeFile, stat } from 'node:fs/promises';
import { dirname, join, resolve, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
function summarizeNs(samples) {
  if (!samples.length || samples.some(n => !Number.isFinite(n) || n <= 0)) throw Error('Invalid GPU samples');
  const sorted = [...samples].sort((a, b) => a - b);
  return { medianNs: sorted[Math.floor(sorted.length / 2)],
    p95Ns: sorted[Math.ceil(sorted.length * .95) - 1], minNs: sorted[0], maxNs: sorted.at(-1) };
}
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { dawnCreateOptions } from './dawn-capture-compile.mjs';

const MAX_MEASURED = 120, WARM_CYCLES = 3, MEASURED_CYCLES = 40;
const bufferKind = kind => kind === 'uniform' ? 'uniform' : kind === 'storage' ? 'storage' : null;

/** Same-device warm A/B/A GPU timestamp witness for one staged v4 fixture; tools-only, not game FPS. */
export async function benchPointPairDawn(fixtureDir, dawnModule, reportPath, { scenario = 'v4-overlapping', arm = 'candidate' } = {}) {
  if (typeof fixtureDir !== 'string' || typeof dawnModule !== 'string' || !isAbsolute(dawnModule)
      || typeof reportPath !== 'string') throw TypeError('Fixture directory, absolute Dawn module and report path required');
  if (!(await stat(dawnModule)).isFile()) throw Error('Dawn entry must be a file');
  const root = resolve(fixtureDir);
  const receipt = JSON.parse(await readFile(join(root, 'receipt.json'), 'utf8'));
  if (receipt.candidateMode !== 'actor-coordinate-reuse') throw Error('Benchmark requires actor-coordinate-reuse staging');
  const record = receipt.scenarios.find(s => s.name === scenario);
  if (!record || record.version !== 4 || !record.fixtures[arm]) throw Error('V4 scenario fixture missing');
  const loadFixture = async name => {
    const fixture = JSON.parse(await readFile(join(root, name), 'utf8'));
    if (fixture.schema !== 1 || fixture.entryPoint !== 'pointPairNumericMain') throw Error('Fixture contract');
    return fixture;
  };
  const fixtureA = await loadFixture(record.fixtures.original);
  const fixtureB = await loadFixture(record.fixtures[arm]);
  const api = await import(pathToFileURL(resolve(dawnModule)).href);
  if (!api.create || !api.globals) throw Error('Dawn module must export create and globals');
  Object.assign(globalThis, api.globals);
  const report = await withDawnRuntime(api.create(dawnCreateOptions('d3d12')), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' });
    if (!adapter) throw Error('No WebGPU adapter');
  const timestamp = adapter.features.has('timestamp-query');
    const period = adapter.limits?.timestampPeriod ?? 1;
    const adapterInfo = adapter.info?.description ?? adapter.info?.device ?? 'unknown';
    if (!timestamp) {
      return { schema: 1, status: 'UNSUPPORTED', timestampAvailable: false, adapter: adapterInfo,
        scope: 'GPU timestamp-query unavailable; numeric hash-bound readback only', guards: { maxMeasured: MAX_MEASURED } };
    }
    const device = await adapter.requestDevice({ requiredFeatures: ['timestamp-query'] });
    const owned = [], errors = [];
    let destroying = false;
    device.addEventListener('uncapturederror', e => errors.push(e.message ?? String(e.error)));
    device.lost.then(info => { if (!destroying || info.reason !== 'destroyed') errors.push(`Device lost: ${info.message}`); });
    try {
      const build = async fixture => {
        const loaded = new Map();
        for (const spec of fixture.buffers) {
          const uniform = bufferKind(spec.kind) === 'uniform';
          const size = Math.max(spec.size ?? 0, uniform ? 16 : 0);
          let bytes = null;
          if (typeof spec.path === 'string') bytes = await readFile(join(root, spec.path));
          else if (!Number.isInteger(spec.size) || spec.size < 1) throw Error('Buffer path or size required');
          const byteLength = bytes?.byteLength ?? spec.size;
          const usage = GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC
            | (uniform ? GPUBufferUsage.UNIFORM
              : spec.id === fixture.output ? GPUBufferUsage.STORAGE : GPUBufferUsage.STORAGE);
          const buffer = device.createBuffer({ size: Math.max(byteLength, size), usage });
          if (bytes) device.queue.writeBuffer(buffer, 0, bytes);
          owned.push(buffer); loaded.set(spec.id, buffer);
        }
        const layout = device.createBindGroupLayout({ entries: fixture.groups[0].map(({ binding, buffer }) => {
          const spec = fixture.buffers.find(b => b.id === buffer);
          const kind = bufferKind(spec?.kind);
          return { binding, visibility: GPUShaderStage.COMPUTE,
            buffer: { type: kind === 'uniform' ? 'uniform' : loaded.get(buffer) === loaded.get(fixture.output) ? 'storage' : 'read-only-storage' } };
        }) });
        const module = device.createShaderModule({ code: fixture.code });
        const messages = (await module.getCompilationInfo()).messages;
        if (messages.some(m => m.type === 'error')) throw Error(JSON.stringify(messages));
        const pipeline = await device.createComputePipelineAsync({
          layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
          compute: { module, entryPoint: fixture.entryPoint },
        });
        const bindGroup = device.createBindGroup({ layout, entries: fixture.groups[0].map(({ binding, buffer }) => ({
          binding, resource: { buffer: loaded.get(buffer) },
        })) });
        return { pipeline, bindGroup, dispatch: fixture.dispatch, result: loaded.get(fixture.output) };
      };
      const runA = await build(fixtureA), runB = await build(fixtureB);
      const queryCount = MEASURED_CYCLES * 3 * 2;
      const queries = device.createQuerySet({ type: 'timestamp', count: queryCount }); owned.push(queries);
      const resolve = device.createBuffer({ size: queryCount * 8, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC }); owned.push(resolve);
      const timing = device.createBuffer({ size: queryCount * 8, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }); owned.push(timing);
      const runners = [runA, runB, runA];
      let queryIndex = 0;
      const encodeCycle = measured => {
        const encoder = device.createCommandEncoder();
        for (let i = 0; i < 3; i++) {
          const run = runners[i], first = queryIndex;
          const pass = encoder.beginComputePass(measured ? {
            timestampWrites: { querySet: queries, beginningOfPassWriteIndex: first, endOfPassWriteIndex: first + 1 },
          } : {});
          pass.setPipeline(run.pipeline); pass.setBindGroup(0, run.bindGroup);
          pass.dispatchWorkgroups(run.dispatch[0], run.dispatch[1] ?? 1, run.dispatch[2] ?? 1);
          pass.end();
          queryIndex += measured ? 2 : 0;
        }
        device.queue.submit([encoder.finish()]);
      };
      for (let c = 0; c < WARM_CYCLES; c++) encodeCycle(false);
      for (let c = 0; c < MEASURED_CYCLES; c++) encodeCycle(true);
      const encoder = device.createCommandEncoder();
      encoder.resolveQuerySet(queries, 0, queryIndex, resolve, 0);
      encoder.copyBufferToBuffer(resolve, 0, timing, 0, queryIndex * 8);
      device.queue.submit([encoder.finish()]);
      await timing.mapAsync(GPUMapMode.READ);
      const stamps = new BigUint64Array(timing.getMappedRange().slice(0, queryIndex * 8)); timing.unmap();
      const ns = { 'A-original': [], 'B-candidate': [] };
      for (let si = 0, c = 0; c < MEASURED_CYCLES; c++) {
        for (let i = 0; i < 3; i++, si++) {
          const key = i === 1 ? 'B-candidate' : 'A-original';
          const start = stamps[si * 2], end = stamps[si * 2 + 1];
          if (!(end > start)) throw Error('Invalid GPU timestamp interval');
          ns[key].push(Number(end - start) * period);
        }
      }
      const measuredTotal = ns['A-original'].length + ns['B-candidate'].length;
      if (measuredTotal > MAX_MEASURED) throw Error('Measured sample budget exceeded');
      if (errors.length) throw Error(errors.join('; '));
      const kernels = ['A-original', 'B-candidate'].map(name => ({
        name, sampleCount: ns[name].length, ...summarizeNs(ns[name]),
      }));
      return { schema: 1, status: 'PASS', timestampAvailable: true, adapter: adapterInfo, timestampPeriod: period,
        fixture: `${scenario}/${arm}`, warmCycles: WARM_CYCLES, measuredCycles: MEASURED_CYCLES,
        measuredSamples: measuredTotal, guards: { maxMeasured: MAX_MEASURED, sameDevice: true, fixedFixture: true },
        scope: 'Tools-only warm A/B/A compute dispatch on one synthetic v4 fixture; GPU timestamps only, not compile/wall or game FPS',
        kernels };
    } finally {
      destroying = true;
      owned.reverse().forEach(r => r.destroy?.());
      device.destroy();
    }
  });
  await writeFile(reportPath, JSON.stringify(report, null, 2));
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [fixtureDir, dawn, reportPath, ...extra] = process.argv.slice(2);
  if (!fixtureDir || !dawn || !reportPath || extra.length) {
    throw Error('Usage: bench-point-pair-dawn.mjs <fixture-dir> <absolute-dawn-index.js> <report.json>');
  }
  console.log(JSON.stringify(await benchPointPairDawn(fixtureDir, dawn, reportPath)));
}