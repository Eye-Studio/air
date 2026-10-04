import { createLiquidBoundaryEnergyGpu } from '../rhi/liquid-boundary-energy-gpu.mjs';
import { createLiquidBoundaryKickGpu } from '../rhi/liquid-boundary-kick-gpu.mjs';
import { createBoundaryKickFixtures, validateBoundaryKick } from './boundary-kick-fixtures.mjs';
import { runBoundaryKickRootCases } from './boundary-kick-root-browser.mjs';

const report = { phase: 'initializing', errors: [], cases: [] };
const show = () => { document.querySelector('#results').textContent = JSON.stringify(report, null, 2); };
let device, energy, kick;
const resources = [];
const track = b => { resources.push(b); return b; };
const hash = async source => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
  new TextEncoder().encode(source))), b => b.toString(16).padStart(2, '0')).join('');
try {
  const adapter = await navigator.gpu?.requestAdapter();
  if (!adapter) throw Error('WebGPU unavailable');
  device = await adapter.requestDevice();
  device.addEventListener('uncapturederror', e => { report.errors.push(e.error.message); show(); });
  const sources = {};
  for (const [name, file] of [['energy', 'liquid-surface-energy-boundary'], ['kick', 'liquid-boundary-kick']]) {
    const response = await fetch(`../shaders/compute/${file}.wgsl`, { cache: 'no-store' });
    if (!response.ok) throw Error(`${file}: HTTP ${response.status}`);
    sources[name] = await response.text();
  }
  report.kickHash = await hash(sources.kick);
  const fixtures = createBoundaryKickFixtures();
  const capacity = fixtures[0].positions.length / 4;
  energy = await createLiquidBoundaryEnergyGpu(device, sources.energy, { capacity });
  kick = await createLiquidBoundaryKickGpu(device, sources.kick, { capacity });
  const upload = (array, label) => {
    const buffer = track(device.createBuffer({ label, size: Math.max(16, array.byteLength),
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST }));
    if (array.byteLength) device.queue.writeBuffer(buffer, 0, array);
    return buffer;
  };
  for (const fixture of fixtures) {
    report.phase = fixture.name; show();
    const positions = upload(fixture.positions, 'frozen geometry padding');
    const velocities = upload(fixture.velocities, 'frozen velocities');
    const forces = upload(fixture.initial, 'published force N');
    const frozen = upload(fixture.frozen, 'frozen force N');
    const offsets = upload(fixture.offsets, 'admitted CSR offsets');
    const neighbors = upload(fixture.neighbors, 'admitted CSR neighbors');
    const root = upload(Uint32Array.of(fixture.rootFailure ?? 0, 17, 23, 31), 'sticky root status');
    const energyStatus = upload(new Uint32Array(4), 'frozen completed energy status');
    device.pushErrorScope('validation');
    let scopeOpen = true;
    try {
      const encoder = device.createCommandEncoder({ label: 'boundary energy then mass kick, no intermediate readback' });
      const forceStage = energy.encode(encoder, { parameters: fixture.uniform,
        positions, published: forces, frozen, offsets, neighbors });
      resources.push(...forceStage.uniforms);
      encoder.copyBufferToBuffer(forceStage.status, 0, energyStatus, 0, 16);
      if (fixture.corruptStatus !== undefined) {
        const words = Uint32Array.of(0, fixture.total, fixture.neighbors.length, fixture.total);
        words[fixture.corruptStatus] = fixture.corruptStatus === 0 ? 1 : words[fixture.corruptStatus] - 1;
        const injected = upload(words, 'completed-work negative');
        encoder.copyBufferToBuffer(injected, 0, energyStatus, 0, 16);
      }
      if (fixture.corruptOffset) {
        const injected = upload(Uint32Array.of(fixture.neighbors.length + 1), 'CSR terminal negative');
        encoder.copyBufferToBuffer(injected, 0, offsets, fixture.total * 4, 4);
      }
      if (fixture.injectedForce !== undefined) {
        const injected = upload(Float32Array.of(fixture.injectedForce, 0, 0, 0), 'one overflowing fluid lane');
        encoder.copyBufferToBuffer(injected, 0, forces, 0, 16);
      }
      const step = kick.encode(encoder, { countF: fixture.countF, countB: fixture.countB,
        dt: fixture.dt, mass: fixture.mass, maxEdges: fixture.neighbors.length,
        positions, velocities, forces, status: energyStatus, offsets, frameStatus: root });
      resources.push(...step.uniforms);
      const bytes = capacity * 16;
      const readback = track(device.createBuffer({ size: bytes + 16,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }));
      encoder.copyBufferToBuffer(step.velocities, 0, readback, 0, bytes);
      encoder.copyBufferToBuffer(root, 0, readback, bytes, 16);
      device.queue.submit([encoder.finish()]);
      await readback.mapAsync(GPUMapMode.READ);
      let returned;
      try { returned = readback.getMappedRange().slice(0); } finally { readback.unmap(); }
      const actual = new Float32Array(returned, 0, capacity * 4);
      const rootWords = new Uint32Array(returned, bytes, 4);
      const result = validateBoundaryKick(fixture, actual, rootWords);
      if (rootWords[1] !== 17 || rootWords[2] !== 23 || rootWords[3] !== 31)
        throw Error(`${fixture.name}: changed unrelated root words`);
      if (fixture.rootFailure && (rootWords[0] & fixture.rootFailure) !== fixture.rootFailure)
        throw Error(`${fixture.name}: cleared prior root failure`);
      const error = await device.popErrorScope(); scopeOpen = false;
      if (error) throw Error(error.message);
      report.cases.push({ name: fixture.name, accepted: true, ...result, root: [...rootWords] });
      show();
    } finally { if (scopeOpen) await device.popErrorScope(); }
  }
  report.cases.push(...await runBoundaryKickRootCases(device, energy, kick, fixtures[0], upload, track));
  report.phase = report.errors.length ? 'failed' : 'passed';
  report.scope = 'Actual GPU force-N -> mass-aware velocities plus production root publication/rollback across kicks. Not pressure/moving-wall gameplay integration or visible puddle acceptance.';
} catch (error) { report.phase = 'failed'; report.failure = error.message; }
finally {
  if (device) {
    try { await device.queue.onSubmittedWorkDone(); } catch { device.destroy(); await device.lost; }
    kick?.destroy(); energy?.destroy(); resources.forEach(b => b.destroy()); device.destroy();
  }
  show();
}
