import { createPointSeedWriter } from './point-seed-writer.mjs';
import { preparePointViewSource } from '../engine/terrain/point-view-qualification.mjs';

let generation = 0;
/** Called only after the scene-buffer owner's packet validation. Copies the
 * point coefficients once; it never retains the caller's mutable packet. */
export function createLivePointSeedSource(packet) {
  if (packet[0] !== 3) return null;
  const d = packet[15], frame = packet.slice(d + 4, d + 36);
  return preparePointViewSource({ frame,
    samples: packet.subarray(packet[d + 2], packet[d + 2] + frame[7] * frame[11]),
    generation: 'live-point-' + ++generation });
}

/** Private mono source consumer, replacing (never stacking) the raster seed.
 * Scene buffers own the CPU source and its publication/rollback lifetime. */
export async function createPrimaryPointSeedResource(device, { layout, code, signal,
  createWriter = createPointSeedWriter, now = () => performance.now(), pipelineCache = null } = {}) {
  if (!layout) throw TypeError('Point seed sampled layout');
  if (typeof now !== 'function') throw TypeError('Point seed preparation clock');
  const writer = await createWriter(device, { code, signal, pipelineCache });
  let closed = false, disposing = null, encoding = null, token = null;
  let enabled = true, target = null, currentSource = null, prepared = null, frameSize = null;
  let preparationCount = 0, lastPreparationMs = 0, maxPreparationMs = 0;
  const planMetrics = () => Object.freeze({ preparationCount, lastPreparationMs, maxPreparationMs,
    qualifiedPixels: prepared?.plan.qualifiedPixels ?? 0, inspections: prepared?.plan.inspections ?? 0,
    sourceIndexBuilds: currentSource?.status().indexBuilds ?? 0 });
  const retirements = new Set();
  const idle = () => { if (closed) throw Error('Point seed resource closed'); if (encoding) throw Error('Point seed resource requires idle encoder'); };
  const dropPlan = () => { prepared?.close(); prepared = null; currentSource = null; };
  const retire = texture => {
    const job = Promise.resolve().then(() => device.queue.onSubmittedWorkDone()).catch(() => {}).then(() => texture.destroy());
    retirements.add(job); job.finally(() => retirements.delete(job)); return job;
  };
  function ensureTarget(width, height) {
    if (![width, height].every(n => Number.isSafeInteger(n) && n > 0 && n <= (device.limits?.maxTextureDimension2D ?? 8192)))
      throw RangeError('Point seed target dimensions');
    if (target?.width === width && target.height === height) return target;
    const texture = device.createTexture({ label: 'primary-point-seed', size: [width, height], format: 'rgba32float', usage: 4 | 8 | 16 });
    let next;
    try {
      const view = texture.createView();
      next = { texture, view, width, height, bindGroup: device.createBindGroup({ layout, entries: [{ binding: 0, resource: view }] }) };
    } catch (error) { texture.destroy(); throw error; }
    if (target) void retire(target.texture);
    target = next; return next;
  }
  return Object.freeze({
    setSource(value) { idle(); if (!value || typeof value !== 'object') throw TypeError('Point seed source token');
      if (token === value) return false; token = value; dropPlan(); return true; },
    setEnabled(value) { idle(); if (typeof value !== 'boolean') throw TypeError('Point seed enabled flag');
      const changed = value !== enabled; enabled = value; return changed; },
    beginFrame(encoder) { idle(); writer.beginFrame(encoder); encoding = encoder; frameSize = null; },
    encodeView({ encoder, token: requestToken, pointSource, uniforms, uniformBuffer, reliefBuffer,
      viewport, targetWidth, targetHeight } = {}) {
      if (closed || !encoding || encoder !== encoding) throw Error('Point seed resource encoder mismatch');
      if (frameSize && (frameSize.width !== targetWidth || frameSize.height !== targetHeight))
        throw Error('Point seed target resize requires a new frame');
      const output = ensureTarget(targetWidth, targetHeight);
      frameSize = { width: targetWidth, height: targetHeight };
      const mono = viewport?.x === 0 && viewport?.y === 0 && viewport.width === targetWidth && viewport.height === targetHeight;
      const source = enabled && requestToken === token && mono ? pointSource?.source : null;
      const inputs = source ? { generation: source.generation, frame: pointSource.frame, uniforms } : null;
      if (!source) dropPlan();
      else if (source !== currentSource || !source.matchesPrepared(prepared, inputs)) {
        dropPlan();
        const start = now();
        prepared = source.prepareView({ frame: pointSource.frame, uniforms,
          // Bound optional acceleration work. Unqualified pixels still use
          // canonical Trace; this does not lower terrain/rendering detail.
          plannerOptions: { maxLeaves: 16, coveragePhases: [0, 1, 2, 3, 4] } });
        currentSource = source;
        preparationCount++;
        lastPreparationMs = Math.max(0, now() - start);
        maxPreparationMs = Math.max(maxPreparationMs, lastPreparationMs);
      }
      let admitted = false;
      if (mono) {
        const result = writer.encodeView({ encoder, source, prepared, inputs, uniformBuffer, reliefBuffer,
          target: output.texture, width: targetWidth, height: targetHeight });
        admitted = result.planMatched && prepared.plan.qualifiedPixels > 0;
      } else {
        const pass = encoder.beginRenderPass({ label: 'primary-point-seed-unknown', colorAttachments: [
          { view: output.view, loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: -1 } },
        ] }); pass.end();
      }
      return Object.freeze({ bindGroup: output.bindGroup, admitted,
        generation: admitted ? source.generation : null, revision: admitted ? 1 : 0, planMetrics: planMetrics() });
    },
    finishFrame(encoder) { if (!encoding || encoder !== encoding) throw Error('Point seed resource finish encoder mismatch');
      writer.finishFrame(encoder); encoding = null; },
    status() { return { mode: 'point', enabled, generation: currentSource?.generation ?? null,
      meshes: 0, installing: false, encoding: !!encoding, ...planMetrics() }; },
    dispose() {
      if (disposing) return disposing;
      idle(); closed = true; dropPlan();
      disposing = Promise.all([writer.dispose(), ...retirements, ...(target ? [retire(target.texture)] : [])]).then(() => { target = null; });
      return disposing;
    },
  });
}
