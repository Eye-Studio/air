/** Numerical reduction witnesses; these records are not simulated water. */
export async function checkContactImpulseReduction(device, source) {
  const layout = device.createBindGroupLayout({ entries: Array.from({ length: 6 }, (_, binding) => ({
    binding, visibility: GPUShaderStage.COMPUTE,
    buffer: { type: binding === 0 ? 'uniform' : binding === 1 ? 'read-only-storage' : 'storage' },
  })) });
  const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
  const module = device.createShaderModule({ code: source });
  const pipelines = [];
  for (const entryPoint of ['reduceContactPartials', 'sumContactImpulse', 'publishContactImpulse'])
    pipelines.push(await device.createComputePipelineAsync({ layout: pipelineLayout, compute: { module, entryPoint } }));
  const records = new Float32Array(65 * 8);
  for (let i = 0; i < 65; i++) { records[i * 8] = .001; records[i * 8 + 6] = -.00006; }
  const overflow = new Float32Array(records.length); overflow[0] = overflow[64 * 8] = 2e38;
  const padding = records.slice(); padding[3] = 1;
  const nonfinite = records.slice(); nonfinite[0] = NaN;
  const cases = [
    { name: 'two-workgroup-reduction', records, count: 65, expected: [.065, 0, 0, 0, 0, 0, -.0039, 0] },
    { name: 'empty-excludes-poisoned-inactive-records', records: nonfinite, count: 0, expected: Array(8).fill(0) },
    { name: 'cross-workgroup-f32-overflow', records: overflow, count: 65, fail: true },
    { name: 'nonzero-padding-rejects', records: padding, count: 65, fail: true },
    { name: 'nan-record-rejects', records: nonfinite, count: 65, fail: true },
    { name: 'sticky-root-rejects', records, count: 65, fail: true, root: 1 },
    { name: 'short-feedback-rejects-before-publication', records, count: 65, fail: true, feedbackBytes: 32 },
  ];
  const results = [];
  for (const fixture of cases) {
    const buffers = [];
    const make = (bytes, usage) => {
      const buffer = device.createBuffer({ size: bytes, usage }); buffers.push(buffer); return buffer;
    };
    try {
      const uniform = make(16, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
      const input = make(records.byteLength, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
      const partials = make(64, GPUBufferUsage.STORAGE);
      const working = make(32, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);
      const root = make(16, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST);
      const feedback = make(fixture.feedbackBytes ?? 48, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);
      const read = make(96, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST);
      device.queue.writeBuffer(uniform, 0, new Uint32Array([fixture.count, 65, 37, 0]));
      device.queue.writeBuffer(input, 0, fixture.records);
      device.queue.writeBuffer(root, 0, new Uint32Array([fixture.root ?? 0, 0, 0, 0]));
      const group = device.createBindGroup({ layout, entries: [uniform, input, partials, working, root, feedback]
        .map((buffer, binding) => ({ binding, resource: { buffer } })) });
      const encoder = device.createCommandEncoder();
      for (let i = 0; i < pipelines.length; i++) {
        const pass = encoder.beginComputePass(); pass.setPipeline(pipelines[i]); pass.setBindGroup(0, group);
        pass.dispatchWorkgroups(i === 0 ? Math.max(1, Math.ceil(fixture.count / 64)) : 1); pass.end();
      }
      encoder.copyBufferToBuffer(working, 0, read, 0, 32);
      encoder.copyBufferToBuffer(root, 0, read, 32, 16);
      encoder.copyBufferToBuffer(feedback, 0, read, 48, fixture.feedbackBytes ?? 48);
      device.queue.submit([encoder.finish()]); await read.mapAsync(GPUMapMode.READ);
      const bytes = read.getMappedRange().slice(0); read.unmap();
      const actual = Array.from(new Float32Array(bytes, 0, 8));
      const status = new Uint32Array(bytes, 32, 4)[0];
      if (Boolean(status) !== Boolean(fixture.fail)) throw Error(`${fixture.name}: root ${status}`);
      for (let i = 0; i < 8; i++) {
        if (!Number.isFinite(actual[i]) || (fixture.fail ? actual[i] !== 0
          : Math.abs(actual[i] - fixture.expected[i]) > 1e-8)) throw Error(`${fixture.name}: working[${i}]=${actual[i]}`);
      }
      if (!fixture.feedbackBytes) {
        const payload = Array.from(new Float32Array(bytes, 48, 8));
        const meta = Array.from(new Uint32Array(bytes, 80, 4));
        if (payload.some((v, i) => v !== actual[i]) || meta.join() !== [37, fixture.fail ? 0 : 1, 1, 0].join())
          throw Error(`${fixture.name}: feedback mismatch`);
      }
      results.push({ name: fixture.name, passed: true, numericalFixture: true, actual, status });
    } finally {
      await device.queue.onSubmittedWorkDone();
      for (const buffer of buffers) buffer.destroy();
    }
  }
  return results;
}
