import { createLiquidRigidFeedbackQueue } from '../rhi/liquid-rigid-feedback-queue.mjs';

const report = { phase: 'initializing', cases: [], errors: [] };
const show = () => { document.getElementById('results').textContent = JSON.stringify(report, null, 2); };
const check = (condition, message) => { if (!condition) throw Error(message); };
let device, snapshots;
const owned = [];
function payload(frameId, accepted, linear, angular) {
  const bytes = new ArrayBuffer(48);
  new Float32Array(bytes).set([...linear, 0, ...angular, 0]);
  new Uint32Array(bytes, 32).set([frameId, accepted, 1, 0]);
  return bytes;
}
function staging(bytes) {
  const buffer = device.createBuffer({ size: 48, usage: GPUBufferUsage.COPY_SRC, mappedAtCreation: true });
  new Uint8Array(buffer.getMappedRange()).set(new Uint8Array(bytes));
  buffer.unmap(); owned.push(buffer); return buffer;
}
try {
  const adapter = await navigator.gpu.requestAdapter();
  check(adapter, 'WebGPU unavailable');
  device = await adapter.requestDevice();
  device.addEventListener('uncapturederror', e => { report.errors.push(e.error.message); show(); });
  snapshots = createLiquidRigidFeedbackQueue(device, { capacity: 2 });
  const source = device.createBuffer({ size: 48, usage: GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
  owned.push(source);
  const capture = (frameId, accepted, linear, angular, ownerGeneration = 1, bodyGeneration = 1) => {
    const encoder = device.createCommandEncoder();
    encoder.copyBufferToBuffer(staging(payload(frameId, accepted, linear, angular)), 0, source, 0, 48);
    const ticket = snapshots.encodeCapture(encoder, { buffer: source, frameId, ownerGeneration, bodyGeneration });
    device.queue.submit([encoder.finish()]);
    ticket.markSubmitted();
    return ticket;
  };
  const first = capture(1, 1, [.125, -.25, .5], [.75, -1, 1.25]);
  const second = capture(2, 0, [0, 0, 0], [0, 0, 0]);
  // Do not request mapping until the shared source has already been overwritten.
  await device.queue.onSubmittedWorkDone();
  const a = await first.read(), b = await second.read();
  check(a.frameId === 1 && a.accepted && a.ownerGeneration === 1 && a.bodyGeneration === 1, 'first identity');
  check(a.linear.join() === '.125,-.25,.5'.split(',').map(Number).join(), 'first linear snapshot');
  check(a.angular.join() === [.75, -1, 1.25].join(), 'first angular snapshot');
  check(b.frameId === 2 && !b.accepted && [...b.linear, ...b.angular].every(x => x === 0), 'fresh rejected snapshot');
  report.cases.push({ name: 'source-overwritten-before-first-read', passed: true, first: a, second: b });
  const third = await capture(1, 1, [2, 0, 0], [0, 3, 0], 2, 2).read();
  check(third.ownerGeneration === 2 && third.bodyGeneration === 2 && third.frameId === 1, 'generation restart');
  check(third.linear[0] === 2 && third.angular[1] === 3, 'generation snapshot');
  report.cases.push({ name: 'new-owner-generation-restarts-attempt-id', passed: true });
  const encoder = device.createCommandEncoder();
  encoder.copyBufferToBuffer(staging(payload(99, 1, [1, 0, 0], [0, 0, 0])), 0, source, 0, 48);
  const invalid = snapshots.encodeCapture(encoder, { buffer: source, frameId: 2, ownerGeneration: 2, bodyGeneration: 2 });
  device.queue.submit([encoder.finish()]);
  invalid.markSubmitted();
  let rejected = false;
  try { await invalid.read(); } catch { rejected = true; }
  check(rejected, 'mismatched raw frame ID must reject');
  report.cases.push({ name: 'actual-gpu-metadata-mismatch-rejected', passed: true });
  report.phase = report.errors.length ? 'failed' : 'passed';
} catch (error) {
  report.phase = 'failed'; report.errors.push(String(error.stack ?? error));
} finally {
  if (device) await device.queue.onSubmittedWorkDone();
  snapshots?.dispose();
  for (const buffer of owned) buffer.destroy();
  show();
}
