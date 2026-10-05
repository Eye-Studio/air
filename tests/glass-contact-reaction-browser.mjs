import { makeGlassContactReactionFixtures, glassContactReactionEntry,
  validateGlassContactReaction } from './glass-contact-reaction-fixture.mjs';
import { createLiquidFluidGpu } from '../rhi/liquid-fluid-gpu.mjs';
import { createGlassVessel } from '../engine/water/vessel.mjs';
import { packLiquidMotionParameters } from '../engine/water/motion-packet.mjs';
import { stepLiquid } from '../engine/water/liquid-step.mjs';

const report = { phase: 'initializing', cases: [], errors: [] };
const show = () => { document.getElementById('results').textContent = JSON.stringify(report, null, 2); };
let device;
let fluid;
let scopeOpen = false;
const buffers = [];
try {
  const adapter = await navigator.gpu?.requestAdapter();
  if (!adapter) throw Error('WebGPU unavailable');
  device = await adapter.requestDevice();
  device.addEventListener('uncapturederror', e => { report.errors.push(e.error.message); show(); });
  device.pushErrorScope('validation');
  scopeOpen = true;
  const response = await fetch('../shaders/compute/liquid-glass-contact.wgsl', { cache: 'no-store' });
  if (!response.ok) throw Error(`contact source HTTP ${response.status}`);
  const source = await response.text();
  report.shaderSha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
    new TextEncoder().encode(source))), x => x.toString(16).padStart(2, '0')).join('');
  const module = device.createShaderModule({ code: source + glassContactReactionEntry });
  const info = await module.getCompilationInfo();
  const errors = info.messages.filter(x => x.type === 'error');
  if (errors.length) throw Error(errors.map(x => `${x.lineNum}:${x.linePos} ${x.message}`).join('\n'));
  const pipeline = await device.createComputePipelineAsync({ layout: 'auto',
    compute: { module, entryPoint: 'contactReactionProbe' } });
  for (const fixture of makeGlassContactReactionFixtures()) {
    const input = device.createBuffer({ size: 128, usage: GPUBufferUsage.STORAGE, mappedAtCreation: true });
    new Float32Array(input.getMappedRange()).set(fixture.input); input.unmap(); buffers.push(input);
    const output = device.createBuffer({ size: 64, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
    const read = device.createBuffer({ size: 64, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    buffers.push(output, read);
    const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
      { binding: 0, resource: { buffer: input } }, { binding: 1, resource: { buffer: output } },
    ] });
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass(); pass.setPipeline(pipeline);
    pass.setBindGroup(0, group); pass.dispatchWorkgroups(1); pass.end();
    encoder.copyBufferToBuffer(output, 0, read, 0, 64); device.queue.submit([encoder.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    const actual = new Float32Array(read.getMappedRange()).slice(); read.unmap();
    report.cases.push(validateGlassContactReaction(fixture, actual)); show();
  }
  const sources = { contact: source };
  for (const key of ['motion', 'density', 'frame', 'root']) {
    const response = await fetch(`../shaders/compute/liquid-${key}.wgsl`, { cache: 'no-store' });
    if (!response.ok) throw Error(`${key} source HTTP ${response.status}`);
    sources[key] = await response.text();
  }
  let diagnostic;
  if (new URLSearchParams(location.search).has('diagnostic')) {
    const { instrumentGlassContact } = await import('../tools/glass-contact-diagnostic-source.mjs');
    diagnostic = instrumentGlassContact(sources.contact, sources.motion);
    sources.contact = diagnostic.contact;
    sources.motion = diagnostic.motion;
  }
  const vessel = createGlassVessel();
  const initialVessel = new Float32Array(12); initialVessel.set([0, 0, 0, 1], 4);
  fluid = await createLiquidFluidGpu(device, sources, { capacity: 1, bucketCount: 16 });
  for (const fixture of [
    { name: 'production-keeps-terminal-ccd-velocity', dt: .009,
      position: [.030, .040, .010, 0], velocity: [1, 0, 0, 0] },
    { name: 'production-long-glancing-contact', dt: .025,
      position: [.020, .040, .012, 0], velocity: [1, 0, .2, 0] },
    { name: 'production-upper-cavity-glancing-contact', dt: .009,
      position: [.010, .110, .030, 0], velocity: [0, 0, 1, 0] },
  ]) {
  const parameters = packLiquidMotionParameters({ vessel, dt: fixture.dt, radius: .001,
    tolerance: 1e-7, authoredAngularPath: 0 });
  const position = new Float32Array(fixture.position);
  const velocity = new Float32Array(fixture.velocity);
  fluid.upload(position, velocity, initialVessel, 1);
  const state = fluid.stepFrame([parameters], { h: .02, mass: .001, restDensity: 1000,
    epsilon: 1e-6, maxVisits: 64, maxWork: 8192, iterations: 1 });
  const read = device.createBuffer({ size: 48, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  buffers.push(read);
  const encoder = device.createCommandEncoder();
  encoder.copyBufferToBuffer(state.positions, 0, read, 0, 16);
  encoder.copyBufferToBuffer(state.velocities, 0, read, 16, 16);
  encoder.copyBufferToBuffer(state.status, 0, read, 32, 16);
  device.queue.submit([encoder.finish()]); await read.mapAsync(GPUMapMode.READ);
  const output = new Float32Array(read.getMappedRange()).slice(); read.unmap();
  const status = new Uint32Array(output.buffer, 32, 4);
  report.productionStatus = Array.from(status);
  if (status[0] !== 0 && diagnostic) {
    const trace = device.createBuffer({ size: 16, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    buffers.push(trace);
    const encoder = device.createCommandEncoder();
    // COPY_SRC status slice; candidate scratch is intentionally STORAGE-only.
    encoder.copyBufferToBuffer(fluid.status, 512, trace, 0, 16);
    device.queue.submit([encoder.finish()]); await trace.mapAsync(GPUMapMode.READ);
    const values = new Uint32Array(trace.getMappedRange()).slice(); trace.unmap();
    report.contactDiagnostic = { values: Array.from(values), reason: diagnostic.reasons[values[3] - 1] ?? null };
  }
  if (status[0] !== 0) throw Error(`${fixture.name}: CCD failed: ${Array.from(status).join(',')}`);
  const expected = stepLiquid({ vessel, positions: Float64Array.from(position.slice(0, 3)),
    velocities: Float64Array.from(velocity.slice(0, 3)), dt: parameters[3], radius: parameters[8],
    collisionTolerance: parameters[9], smoothingRadius: .02, particleMass: .001,
    restDensity: 1000, epsilon: 1e-6, densityIterations: 1,
    gravity: { x: 0, y: 0, z: 0 }, maxCollisionIterations: 256, maxCollisionWork: 32768 });
  if (!expected.ok) throw Error(`CPU CCD failed: ${expected.reason}`);
  for (let k = 0; k < 3; k++) {
    if (Math.abs(output[k] - expected.positions[k]) > 1e-5
      || Math.abs(output[4 + k] - expected.velocities[k]) > 2e-4)
      throw Error(`production terminal velocity mismatch at ${k}: ${output[4 + k]} vs ${expected.velocities[k]}`);
  }
  report.cases.push({ name: fixture.name, passed: true,
    velocity: Array.from(output.slice(4, 7)), expectedVelocity: Array.from(expected.velocities),
    status: Array.from(status) });
  }
  const validation = await device.popErrorScope();
  scopeOpen = false;
  if (validation) throw Error(validation.message);
  report.phase = report.errors.length ? 'failed' : 'passed';
} catch (error) {
  report.phase = 'failed'; report.errors.push(String(error.stack ?? error));
} finally {
  if (device) await device.queue.onSubmittedWorkDone().catch(e => report.errors.push(String(e)));
  if (scopeOpen) {
    const validation = await device.popErrorScope();
    if (validation) report.errors.push(validation.message);
  }
  await fluid?.dispose();
  for (const buffer of buffers) buffer.destroy();
  if (report.errors.length) report.phase = 'failed';
  device?.destroy(); show();
}
