import { createLiquidFluidGpu } from '../rhi/liquid-fluid-gpu.mjs';
import { createGlassVessel } from '../engine/water/vessel.mjs';
import { packLiquidMotionParameters } from '../engine/water/motion-packet.mjs';
import { specializeContactMotion, specializeContactFrame } from '../engine/water/contact-reaction-source.mjs';
import { createLiquidRigidFeedbackQueue } from '../rhi/liquid-rigid-feedback-queue.mjs';
import { checkContactImpulseReduction } from './liquid-contact-impulse-browser-fixtures.mjs';

const report = { phase: 'initializing', cases: [], errors: [] };
const show = () => { document.getElementById('results').textContent = JSON.stringify(report, null, 2); };
const sources = {};
let device, scopeOpen = false;
let snapshots, joltFixture;
const owners = [], buffers = [];
const density = { h: .02, mass: .001, restDensity: 1000, epsilon: 1e-6,
  maxVisits: 64, maxWork: 8192, iterations: 1 };
const q = { x: 0, y: 0, z: 0, w: 1 };
function packet(dt, floor, previous = [0, 0, 0], current = previous) {
  const pose = position => ({ position: Object.fromEntries(['x', 'y', 'z'].map((k, i) => [k, position[i]])), orientation: { ...q } });
  const vessel = createGlassVessel();
  vessel.previousPose = pose(previous); vessel.pose = pose(current);
  return packLiquidMotionParameters({ vessel, dt, radius: .004, tolerance: 1e-6,
    authoredAngularPath: 0, ...(floor ? { floorY: 0 } : {}) });
}
try {
  const adapter = await navigator.gpu?.requestAdapter();
  if (!adapter) throw Error('WebGPU unavailable');
  device = await adapter.requestDevice();
  device.addEventListener('uncapturederror', e => { report.errors.push(e.error.message); show(); });
  device.pushErrorScope('validation'); scopeOpen = true;
  for (const name of ['contact', 'motion', 'density', 'frame', 'root', 'contactImpulse']) {
    const file = name === 'contact' ? 'glass-contact' : name === 'contactImpulse' ? 'contact-impulse' : name;
    const response = await fetch(`../shaders/compute/liquid-${file}.wgsl`, { cache: 'no-store' });
    if (!response.ok) throw Error(`${name} HTTP ${response.status}`);
    sources[name] = await response.text();
  }
  const hash = async source => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
    new TextEncoder().encode(source))), x => x.toString(16).padStart(2, '0')).join('');
  report.shaderHashes = {
    motion: await hash(`${sources.contact}\n${specializeContactMotion(sources.motion)}`),
    frame: await hash(`${sources.contact}\n${specializeContactFrame(sources.frame)}`),
    density: await hash(sources.density), root: await hash(sources.root),
    contactImpulse: await hash(sources.contactImpulse),
  };
  snapshots = createLiquidRigidFeedbackQueue(device, { capacity: 3 });
  if (new URLSearchParams(location.search).has('jolt')) {
    const factory = (await import('/vendor/jolt-physics/dist/jolt-physics.wasm-compat.js')).default;
    const { createLiquidJoltAcceptanceFixture } = await import('./liquid-jolt-browser-fixture.mjs');
    const { createGlassVesselBody } = await import('../engine/physics/glass-vessel-body.mjs');
    joltFixture = createLiquidJoltAcceptanceFixture(await factory(), {
      createVesselBody: createGlassVesselBody, vessel: createGlassVessel(),
    });
  }
  const cases = [
    { name: 'actual-wall-impulse-and-fixed-origin-moment', p: [.025, .06, 0, 0], v: [1, 0, 0, 0],
      packets: [packet(.02)], expected: [.001, 0, 0, 0, 0, 0, -.00006, 0] },
    { name: 'pause-after-impact-clears-old-reaction', p: [.025, .06, 0, 0], v: [1, 0, 0, 0],
      packets: [packet(0)], expected: Array(8).fill(0) },
    { name: 'empty-frame-publishes-zero-active-count', p: [], v: [], packets: [packet(.01)], expected: [] },
    { name: 'actual-bottom-impulse', p: [.015, .011, 0, 0], v: [0, -1, 0, 0],
      packets: [packet(.01)], expected: [0, -.001, 0, 0, 0, 0, -.000015, 0] },
    { name: 'floor-reaction-is-not-glass-reaction', p: [.1, .012, 0, 0], v: [0, -1, 0, 0],
      packets: [packet(.02, true)], expected: Array(8).fill(0) },
    { name: 'two-substeps-do-not-repeat-consumed-impact', p: [.025, .06, 0, 0], v: [1, 0, 0, 0],
      packets: [packet(.02), packet(.02)], expected: [.001, 0, 0, 0, 0, 0, -.00006, 0] },
    { name: 'mass-scales-physical-impulse-not-dt', p: [.025, .06, 0, 0], v: [1, 0, 0, 0],
      mass: .003, packets: [packet(.02)], expected: [.003, 0, 0, 0, 0, 0, -.00018, 0] },
    { name: 'terminal-projection-exports-only-its-real-velocity-change',
      p: [.0359, .06, 0, 0, .0304, .06, 0, 0], v: Array(8).fill(0),
      restDensity: 100, packets: [packet(.01)], terminal: true },
    { name: 'root-rejection-zeroes-successful-neighbor-impact', p: [.025, .06, 0, 0, .041, .06, .02, 0],
      v: [1, 0, 0, 0, 0, 0, 0, 0], packets: [packet(.02)], fail: true, expected: Array(16).fill(0) },
    { name: 'later-substep-rejection-zeroes-earlier-impulse', p: [.015, .011, 0, 0], v: [0, -1, 0, 0],
      packets: [packet(.01), packet(.01, false, [0, 0, 0], [.1, 0, 0])], maxWork: 2,
      fail: true, expected: Array(8).fill(0) },
    { name: 'paused-frame-has-no-contact-impulse', p: [.025, .06, 0, 0], v: [1, 0, 0, 0],
      packets: [packet(0)], expected: Array(8).fill(0) },
    { name: 'overflow-rejects-entire-contact-export', p: [.0355, .06, 0, 0], v: [10000, 0, 0, 0],
      mass: 1e36, packets: [packet(1e-7)], fail: true, expected: Array(8).fill(0) },
  ];
  const fluid = await createLiquidFluidGpu(device, sources, {
    capacity: 2, bucketCount: 16, contactReaction: true, contactImpulse: true,
  });
  owners.push(fluid);
  for (const fixture of cases) {
    const count = fixture.p.length / 4;
    const vessel = new Float32Array(12); vessel[7] = 1;
    fluid.upload(new Float32Array(fixture.p), new Float32Array(fixture.v), vessel, count);
    const state = fluid.stepFrame(fixture.packets, { ...density, mass: fixture.mass ?? density.mass,
      restDensity: fixture.restDensity ?? density.restDensity,
      maxWork: fixture.maxWork ?? density.maxWork }, { captureContactReaction: {
        queue: snapshots, ownerGeneration: 7, bodyGeneration: 9, solverFrameGeneration: 5,
      } });
    if (state.contactReaction.count !== count) throw Error(`${fixture.name}: stale active reaction count`);
    const bytes = count * 32;
    const particleBytes = count * 16;
    const read = device.createBuffer({ size: bytes + 16 + particleBytes * 2,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    buffers.push(read);
    const encoder = device.createCommandEncoder();
    if (bytes) encoder.copyBufferToBuffer(state.contactReaction.buffer, 0, read, 0, bytes);
    encoder.copyBufferToBuffer(state.status, 0, read, bytes, 16);
    if (particleBytes) {
      encoder.copyBufferToBuffer(state.positions, 0, read, bytes + 16, particleBytes);
      encoder.copyBufferToBuffer(state.velocities, 0, read, bytes + 16 + particleBytes, particleBytes);
    }
    device.queue.submit([encoder.finish()]); await read.mapAsync(GPUMapMode.READ);
    const data = read.getMappedRange().slice(0); read.unmap();
    const actual = new Float32Array(data, 0, count * 8);
    const status = Array.from(new Uint32Array(data, bytes, 4));
    if ((status[0] !== 0) !== Boolean(fixture.fail)) throw Error(`${fixture.name}: unexpected root ${status}`);
    if (fixture.terminal) {
      const positions = new Float32Array(data, bytes + 16, count * 4);
      const velocities = new Float32Array(data, bytes + 16 + particleBytes, count * 4);
      const j = Math.fround(density.mass) * ((positions[0] - Math.fround(fixture.p[0]))
        / fixture.packets[0][3] - velocities[0]);
      if (!(j > 1e-9)) throw Error('terminal fixture did not exercise an inward projection');
      fixture.expected = [j, 0, 0, 0, 0, 0, -positions[1] * j, 0, ...Array(8).fill(0)];
    }
    for (let k = 0; k < actual.length; k++) {
      if ((fixture.fail || k % 4 === 3) && actual[k] !== 0)
        throw Error(`${fixture.name}: failed/padding component${k} is not exactly zero`);
      if (!Number.isFinite(actual[k]) || Math.abs(actual[k] - fixture.expected[k]) > 2e-8)
        throw Error(`${fixture.name}: component${k} ${actual[k]} != ${fixture.expected[k]}`);
    }
    const snapshot = await state.contactReaction.impulse.snapshot.read();
    if (snapshot.frameId !== state.contactReaction.frameId || snapshot.accepted !== !fixture.fail)
      throw Error(`${fixture.name}: reduced metadata mismatch`);
    const expectedJ = [0, 0, 0], expectedK = [0, 0, 0];
    for (let i = 0; i < count; i++) for (let k = 0; k < 3; k++) {
      expectedJ[k] += actual[i * 8 + k]; expectedK[k] += actual[i * 8 + 4 + k];
    }
    for (let k = 0; k < 3; k++) if (Math.abs(snapshot.linear[k] - expectedJ[k]) > 2e-8
      || Math.abs(snapshot.angular[k] - expectedK[k]) > 2e-8)
      throw Error(`${fixture.name}: GPU reduction mismatch`);
    const jolt = joltFixture?.applySnapshot(snapshot);
    report.cases.push({ name: fixture.name, passed: true, impulses: Array.from(actual), status, snapshot, jolt }); show();
  }
  const capture = { queue: snapshots, ownerGeneration: 7, bodyGeneration: 9, solverFrameGeneration: 5 };
  const resetVessel = new Float32Array(12); resetVessel[7] = 1;
  fluid.upload(new Float32Array([.025, .06, 0, 0]), new Float32Array([1, 0, 0, 0]), resetVessel, 1);
  const first = fluid.stepFrame([packet(.02)], density, { captureContactReaction: capture });
  fluid.upload(new Float32Array([.015, .011, 0, 0]), new Float32Array([0, -1, 0, 0]), resetVessel, 1);
  const second = fluid.stepFrame([packet(.01)], density, { captureContactReaction: capture });
  const secondSnapshot = await second.contactReaction.impulse.snapshot.read();
  const firstSnapshot = await first.contactReaction.impulse.snapshot.read();
  if (Math.abs(firstSnapshot.linear[0] - .001) > 2e-8 || firstSnapshot.linear[1] !== 0
    || Math.abs(secondSnapshot.linear[1] + .001) > 2e-8 || secondSnapshot.linear[0] !== 0
    || secondSnapshot.frameId !== firstSnapshot.frameId + 1)
    throw Error('immutable contact snapshot overwritten by later frame');
  report.cases.push({ name: 'immutable-snapshot-survives-later-frame-and-reversed-read', passed: true,
    first: firstSnapshot, second: secondSnapshot });
  report.cases.push(...await checkContactImpulseReduction(device, sources.contactImpulse));
  report.phase = 'passed';
} catch (error) {
  report.phase = 'failed'; report.errors.push(String(error.stack ?? error));
} finally {
  if (device) await device.queue.onSubmittedWorkDone().catch(e => report.errors.push(String(e)));
  if (scopeOpen) {
    const error = await device.popErrorScope();
    if (error) report.errors.push(error.message);
  }
  for (const owner of owners) await owner.dispose().catch(e => report.errors.push(String(e)));
  snapshots?.dispose(); joltFixture?.dispose();
  for (const buffer of buffers) buffer.destroy();
  if (report.errors.length) report.phase = 'failed';
  device?.destroy(); show();
}
