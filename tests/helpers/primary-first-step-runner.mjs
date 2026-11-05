export async function runPrimaryFirstStep(publish) {
  const report = { state: 'running', ok: false, retired: false, hashes: {}, runs: [],
    errors: [], validationErrors: [], uncapturedErrors: [], deviceLosses: [] };
  let device, retiring = false, scoped = false;
  const buffers = [];
  const emit = () => publish(report);
  const sha = async b => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', b)), n => n.toString(16).padStart(2, '0')).join('');
  async function bounded(p, label) {
    let timer;
    try { return await Promise.race([p, new Promise((_, reject) => {
      timer = setTimeout(() => { device?.destroy(); reject(Error('Timeout: ' + label)); }, 30000);
    })]); } finally { clearTimeout(timer); }
  }
  emit();
  try {
    const f = await (await fetch('fixture.json', { cache: 'no-store' })).json(); report.fixture = f;
    if (f.schema !== 1 || f.kind !== 'primary-first-step' || f.count !== 220640 || f.groups !== 3448
        || f.stride !== 12 || f.marker !== 0x66737431 || JSON.stringify(f.phases) !== '[0,1,2,3,4]') throw Error('Fixture identity');
    const inputs = {};
    for (const name of ['source.wgsl', 'uniforms.bin', 'relief.bin']) {
      const response = await bounded(fetch(name, { cache: 'no-store' }), name);
      if (!response.ok) throw Error('Input HTTP: ' + name);
      const bytes = await bounded(response.arrayBuffer(), name + ' bytes');
      report.hashes[name] = await sha(bytes);
      if (report.hashes[name] !== f.files[name]) throw Error('Input hash: ' + name);
      inputs[name] = bytes;
    }
    const adapter = await bounded(navigator.gpu.requestAdapter(), 'adapter');
    if (!adapter) throw Error('No adapter');
    report.adapter = { vendor: adapter.info?.vendor, architecture: adapter.info?.architecture };
    const pending = adapter.requestDevice(); pending.then(d => { if (retiring) d.destroy(); }, () => {});
    device = await bounded(pending, 'device');
    device.addEventListener('uncapturederror', e => report.uncapturedErrors.push(e.error.message));
    device.lost.then(info => { if (!retiring) report.deviceLosses.push({ reason: info.reason, message: info.message }); });
    device.pushErrorScope('validation'); scoped = true;
    const create = (size, usage) => { const b = device.createBuffer({ size, usage }); buffers.push(b); return b; };
    const upload = (bytes, usage) => { const b = create(bytes.byteLength, usage | GPUBufferUsage.COPY_DST); device.queue.writeBuffer(b, 0, bytes); return b; };
    const uniform = upload(inputs['uniforms.bin'], GPUBufferUsage.UNIFORM);
    const relief = upload(inputs['relief.bin'], GPUBufferUsage.STORAGE);
    const control = create(16, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
    const size = f.groups * 48, poison = new Uint32Array(size / 4).fill(0x7fc00000);
    const output = upload(poison, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);
    const read = create(size, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST);
    const module = device.createShaderModule({ code: new TextDecoder().decode(inputs['source.wgsl']) });
    const info = await bounded(module.getCompilationInfo(), 'shader information');
    if (info.messages.some(m => m.type === 'error')) throw Error(info.messages.map(m => m.message).join(';'));
    const pipeline = await bounded(device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: f.entryPoint } }), 'pipeline');
    const groups = [device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
      { binding: 0, resource: { buffer: uniform } }, { binding: 18, resource: { buffer: relief } }] }),
      device.createBindGroup({ layout: pipeline.getBindGroupLayout(1), entries: [] }),
      device.createBindGroup({ layout: pipeline.getBindGroupLayout(2), entries: [] }),
      device.createBindGroup({ layout: pipeline.getBindGroupLayout(3), entries: [
        { binding: 2, resource: { buffer: output } }, { binding: 3, resource: { buffer: control } }] })];
    for (const run of [...f.phases.map(phase => ({ phase, omit: false })), { phase: 0, omit: true }, { phase: 0, omit: false }]) {
      const values = new Float32Array(inputs['uniforms.bin'].slice(0)); values[107] = run.phase;
      device.queue.writeBuffer(uniform, 0, values); device.queue.writeBuffer(control, 0, new Uint32Array([Number(run.omit), 0, 0, 0]));
      device.queue.writeBuffer(output, 0, poison);
      const encoder = device.createCommandEncoder(), pass = encoder.beginComputePass();
      pass.setPipeline(pipeline); groups.forEach((group, i) => pass.setBindGroup(i, group));
      pass.dispatchWorkgroups(f.groups); pass.end(); encoder.copyBufferToBuffer(output, 0, read, 0, size);
      device.queue.submit([encoder.finish()]);
      try {
        await bounded(read.mapAsync(GPUMapMode.READ), 'readback');
        const bytes = read.getMappedRange().slice(0);
        report.runs.push({ ...run, uniformSha256: await sha(values), outputSha256: await sha(bytes), words: Array.from(new Uint32Array(bytes)) });
      } finally { if (read.mapState !== 'unmapped') read.unmap(); }
      emit();
    }
    const [first, , , , , omitted, recovered] = report.runs;
    if (first.outputSha256 !== recovered.outputSha256 || omitted.words.slice(0, 12).some(n => n !== 0x7fc00000)
      || omitted.words.slice(12).some((n, i) => n !== first.words[i + 12])) throw Error('Omission/recovery control');
    await bounded(device.queue.onSubmittedWorkDone(), 'retire queue');
    const validation = await bounded(device.popErrorScope(), 'validation'); scoped = false;
    if (validation) report.validationErrors.push(validation.message);
    if (report.validationErrors.length || report.uncapturedErrors.length || report.deviceLosses.length) throw Error('GPU error');
    report.ok = true;
  } catch (error) { report.errors.push(String(error.stack || error)); }
  finally {
    retiring = true;
    if (scoped) { try { const error = await bounded(device.popErrorScope(), 'scope cleanup'); if (error) report.validationErrors.push(error.message); } catch (error) { report.errors.push(String(error)); } }
    buffers.forEach(b => b.destroy()); device?.destroy(); report.retired = true; report.state = 'complete'; emit();
  }
  return report;
}
