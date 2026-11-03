export function assertParentReuseCostOutput(bits, count, expected = null) {
  if (!(bits instanceof Uint32Array) || !Number.isInteger(count) || count < 1
    || bits.length !== count * 2 || expected && expected.length !== count) throw Error('Cost output extent');
  const floats = new Float32Array(bits.buffer, bits.byteOffset, bits.length);
  const roots = new Uint32Array(count);
  for (let i = 0; i < count; i++) {
    if (!Number.isFinite(floats[i * 2]) || bits[i * 2 + 1] !== (i ^ 0x50524331)
      || expected && expected[i] !== bits[i * 2]) throw Error('Cost output/completion mismatch: ' + i);
    roots[i] = bits[i * 2];
  }
  return roots;
}

/** Tools-only same-device component timing; never a whole-frame FPS result. */
export async function measurePointParentReuseCost({ device, relief, rays, camera, count, compareRoots = true }) {
  if (typeof compareRoots !== 'boolean') throw TypeError('Cost root comparison mode');
  const owned = [], pipelines = {}, groups = {}, values = { original: [], candidate: [] }, creationMs = {};
  const make = (size, usage) => {
    const b = device.createBuffer({ size, usage }); owned.push(b); return b;
  };
  const outputs = {}, bytes = count * 8;
  const query = device.createQuerySet({ type: 'timestamp', count: 2 });
  try {
    const resolve = make(16, GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC);
    const read = make(16 + bytes, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
    for (const arm of ['original', 'candidate']) {
      const code = await (await fetch('./' + arm + '-cost.wgsl')).text();
      const module = device.createShaderModule({ code });
      const info = await module.getCompilationInfo();
      if (info.messages.some(m => m.type === 'error')) throw Error('Cost source compilation: ' + arm);
      const start = performance.now();
      pipelines[arm] = await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'cost' } });
      creationMs[arm] = performance.now() - start;
      outputs[arm] = make(bytes, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST);
      groups[arm] = device.createBindGroup({ layout: pipelines[arm].getBindGroupLayout(0), entries:
        [rays, outputs[arm], camera].map((buffer, binding) => ({ binding, resource: { buffer } }))
          .concat([{ binding: 18, resource: { buffer: relief } }]) });
    }
    const map = async buffer => {
      let timeout;
      try { await Promise.race([buffer.mapAsync(GPUMapMode.READ), new Promise((_, reject) => {
        timeout = setTimeout(() => { buffer.unmap(); reject(Error('Cost readback deadline')); }, 30000);
      })]); } finally { clearTimeout(timeout); }
    };
    const expectedRoots = { original: null, candidate: null };
    const poison = new Uint32Array(count * 2).fill(0x7fc00001);
    const run = async (arm, measured) => {
      device.queue.writeBuffer(outputs[arm], 0, poison);
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass({ timestampWrites: { querySet: query,
        beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 } });
      pass.setPipeline(pipelines[arm]); pass.setBindGroup(0, groups[arm]);
      pass.dispatchWorkgroups(Math.ceil(count / 32)); pass.end();
      encoder.resolveQuerySet(query, 0, 2, resolve, 0);
      encoder.copyBufferToBuffer(resolve, 0, read, 0, 16);
      encoder.copyBufferToBuffer(outputs[arm], 0, read, 16, bytes);
      device.queue.submit([encoder.finish()]);
      await map(read);
      const mapped = read.getMappedRange();
      const stamps = new BigUint64Array(mapped, 0, 2).slice();
      const bits = new Uint32Array(mapped, 16, count * 2).slice(); read.unmap();
      const expected = compareRoots ? expectedRoots.original : expectedRoots[arm];
      expectedRoots[arm] = assertParentReuseCostOutput(bits, count, expected);
      const ms = Number(stamps[1] - stamps[0]) / 1e6;
      if (!(ms > 0 && Number.isFinite(ms))) throw Error('Invalid cost timestamp');
      if (measured) values[arm].push(ms);
    };
    await run('original', false); await run('candidate', false);
    for (let i = 0; i < 8; i++) for (const arm of ['original', 'candidate', 'candidate', 'original']) await run(arm, true);
    const median = data => { const a = [...data].sort((x, y) => x - y); return (a[7] + a[8]) / 2; };
    const originalMs = median(values.original), candidateMs = median(values.candidate);
    return { samplesPerArm: 16, repeatsPerDispatch: 32, dispatchesVerified: 34,
      perDispatchPoisonAndCompletion: true, originalMs, candidateMs,
      changePercent: (candidateMs / originalMs - 1) * 100, values, creationMs,
      outputWordDifferences: compareRoots ? 0 : null, compareRoots,
      scope: 'same-device real-terrain root component only; not whole-frame cost, FPS or cold-compile speedup' };
  } finally { for (const b of owned) b.destroy(); query.destroy(); }
}
