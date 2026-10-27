import { summarizeGpuSamples, benchmarkOrder } from './relief-benchmark-stats.mjs';

export const reliefBenchmarkEntries = `
@compute @workgroup_size(64) fn benchDistance(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=arrayLength(&cases)){return;}
 results[id.x]=vec4f(intersectGlobalReliefDistance(cases[id.x].origin.xyz,cases[id.x].direction.xyz,.01,1e9),0.,0.,0.);
}
@compute @workgroup_size(64) fn benchProjectedHit(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=arrayLength(&cases)){return;}
 let hit=intersectGlobalRelief(cases[id.x].origin.xyz,cases[id.x].direction.xyz,.01,1e9);
 results[id.x]=vec4f(hit.x,0.,0.,0.);
}
@compute @workgroup_size(64) fn benchNormal(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=arrayLength(&cases)){return;}
 results[id.x]=intersectGlobalRelief(cases[id.x].origin.xyz,cases[id.x].direction.xyz,.01,1e9);
}
`;

export async function benchmarkReliefQueries({ device, code, input, global, siteCount, expected, adapterInfo }) {
  if (!device.features.has('timestamp-query')) throw Error('Benchmark requires GPU timestamp-query');
  if (!Number.isInteger(siteCount) || siteCount < 1024 || siteCount > 4225 || expected.length !== siteCount * 4)
    throw RangeError('Benchmark requires the checked wide ray grid');
  const owned = [], warmups = 3, rounds = 9;
  const keep = resource => { owned.push(resource); return resource; };
  try {
    const module = device.createShaderModule({ code: code + reliefBenchmarkEntries });
    const info = await module.getCompilationInfo();
    if (info.messages.some(m => m.type === 'error')) throw Error(info.messages.map(m => m.message).join('\n'));
    const kinds = ['benchDistance', 'benchProjectedHit', 'benchNormal'], pipelines = [], compileMs = [];
    for (const entryPoint of kinds) {
      const start = performance.now();
      pipelines.push(await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint } }));
      compileMs.push(performance.now() - start);
    }
    const bytes = siteCount * 16;
    const outputs = kinds.map(() => keep(device.createBuffer({ size: bytes, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST })));
    const outputReadback = keep(device.createBuffer({ size: bytes * kinds.length, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }));
    const groups = pipelines.map((p, i) => device.createBindGroup({ layout: p.getBindGroupLayout(0), entries: [
      { binding: 0, resource: { buffer: input } }, { binding: 1, resource: { buffer: outputs[i] } },
      { binding: 18, resource: { buffer: global } },
    ] }));
    const queryCount = rounds * kinds.length * 2;
    const queries = keep(device.createQuerySet({ type: 'timestamp', count: queryCount }));
    const resolve = keep(device.createBuffer({ size: queryCount * 8, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC }));
    const timing = keep(device.createBuffer({ size: queryCount * 8, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }));
    const encoder = device.createCommandEncoder(), samples = [];
    for (let round = 0; round < warmups + rounds; round++) {
      for (const kind of benchmarkOrder(round)) {
        const measured = round >= warmups, first = samples.length * 2;
        // Clear outside the timestamp interval so stale warmup output cannot
        // validate an omitted final dispatch. Every checked root is positive.
        encoder.clearBuffer(outputs[kind]);
        const pass = encoder.beginComputePass({ label: kinds[kind], ...(measured ? { timestampWrites: {
          querySet: queries, beginningOfPassWriteIndex: first, endOfPassWriteIndex: first + 1,
        } } : {}) });
        pass.setPipeline(pipelines[kind]); pass.setBindGroup(0, groups[kind]);
        pass.dispatchWorkgroups(Math.ceil(siteCount / 64)); pass.end();
        if (measured) samples.push(kind);
      }
    }
    encoder.resolveQuerySet(queries, 0, queryCount, resolve, 0);
    encoder.copyBufferToBuffer(resolve, 0, timing, 0, queryCount * 8);
    outputs.forEach((buffer, i) => encoder.copyBufferToBuffer(buffer, 0, outputReadback, bytes * i, bytes));
    device.queue.submit([encoder.finish()]);
    await timing.mapAsync(GPUMapMode.READ);
    const stamps = new BigUint64Array(timing.getMappedRange().slice(0)); timing.unmap();
    const durations = kinds.map(() => []);
    samples.forEach((kind, i) => {
      const start = stamps[i * 2], end = stamps[i * 2 + 1];
      if (!(end > start) || end - start > BigInt(Number.MAX_SAFE_INTEGER)) throw Error('Invalid or too-coarse GPU timestamp interval');
      durations[kind].push(Number(end - start));
    });
    await outputReadback.mapAsync(GPUMapMode.READ);
    const values = new Float32Array(outputReadback.getMappedRange().slice(0)); outputReadback.unmap();
    const deltas = kinds.map((_, k) => {
      let maxDelta = 0, maxNormalDelta = 0;
      for (let i = 0; i < siteCount; i++) {
        const t = values[k * siteCount * 4 + i * 4], reference = expected[i * 4];
        if (!(t > 0) || !Number.isFinite(t) || Math.abs(t - reference) > Math.max(.05, Math.abs(reference) * 1e-6))
          throw Error('Benchmark result diverged from checked root: ' + kinds[k] + '/' + i);
        maxDelta = Math.max(maxDelta, Math.abs(t - reference));
        if (k === 2) {
          const at = k * siteCount * 4 + i * 4;
          const n = [values[at + 1], values[at + 2], values[at + 3]];
          const delta = Math.hypot(...n.map((v, c) => v - expected[i * 4 + c + 1]));
          if (!n.every(Number.isFinite) || Math.abs(Math.hypot(...n) - 1) > .05 || delta > .005)
            throw Error('Benchmark normal output is invalid at ' + i);
          maxNormalDelta = Math.max(maxNormalDelta, delta);
        }
      }
      return { maxRootDeltaM: maxDelta, maxNormalDelta: k === 2 ? maxNormalDelta : null };
    });
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code + reliefBenchmarkEntries)));
    return { schema: 1, scope: 'isolated real-ETOPO root queries, NOT full-frame FPS or engine before/after',
      shaderSha256: Array.from(digest, b => b.toString(16).padStart(2, '0')).join(''),
      adapter: adapterInfo, workgroupSize: 64, rays: siteCount, warmupsPerKind: warmups,
      roundsPerKind: rounds, dispatchesPerSample: 1, timestampUnit: 'nanoseconds',
      pipelineWallClockScope: 'observed async creation, cache state unknown',
      measurementLimits: 'GPU clocks, other contexts and driver scheduling are uncontrolled; p95 of nine is the maximum, not a confidence bound',
      kernels: kinds.map((name, i) => ({ name, observedPipelineCreateMs: compileMs[i], ...deltas[i], ...summarizeGpuSamples(durations[i]) })) };
  } finally { for (const resource of owned.reverse()) resource.destroy(); }
}
