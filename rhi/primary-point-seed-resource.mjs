import { createPointSeedWriter } from './point-seed-writer.mjs';
import { preparePointViewSource, POINT_VIEW_RAY_SIGNATURE_WORDS } from '../engine/terrain/point-view-qualification.mjs';

function failedViewSnapshot(source, frame, uniforms) {
  const validShape = frame instanceof Float32Array && frame.length === 32
    && (Array.isArray(uniforms) || uniforms instanceof Float32Array) && uniforms.length === 124;
  return { source, frame: validShape ? Array.from(frame) : null,
    ray: validShape ? POINT_VIEW_RAY_SIGNATURE_WORDS.map(word => Math.fround(uniforms[word])) : null,
    finite: validShape && Array.prototype.every.call(uniforms, value => Number.isFinite(Math.fround(value))),
    phase: validShape && Number.isInteger(uniforms[107]) && uniforms[107] >= 0 && uniforms[107] <= 4
      ? null : uniforms?.[107] };
}
function matchesFailedView(failed, source, frame, uniforms) {
  if (!failed || failed.source !== source) return false;
  const validShape = frame instanceof Float32Array && frame.length === 32
    && (Array.isArray(uniforms) || uniforms instanceof Float32Array) && uniforms.length === 124;
  if (!validShape) return failed.frame === null;
  const phase = Number.isInteger(uniforms[107]) && uniforms[107] >= 0 && uniforms[107] <= 4 ? null : uniforms[107];
  if (!Object.is(phase, failed.phase) || failed.finite !== Array.prototype.every.call(uniforms,
    value => Number.isFinite(Math.fround(value)))) return false;
  return failed.frame !== null && frame.every((value, i) => Object.is(value, failed.frame[i]))
    && POINT_VIEW_RAY_SIGNATURE_WORDS.every((word, i) => Object.is(Math.fround(uniforms[word]), failed.ray[i]));
}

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
  createWriter = createPointSeedWriter, now = () => performance.now() } = {}) {
  if (!layout) throw TypeError('Point seed sampled layout');
  if (typeof now !== 'function') throw TypeError('Point seed preparation clock');
  const writer = await createWriter(device, { code, signal });
  let closed = false, disposing = null, encoding = null, token = null;
  let enabled = true, target = null, currentSource = null, prepared = null, frameSize = null;
  let preparationCount = 0, lastPreparationMs = 0, maxPreparationMs = 0;
  let preparationFailures = 0, failedView = null;
  const planMetrics = () => Object.freeze({ preparationCount, lastPreparationMs, maxPreparationMs,
    preparationFailures, preparationFallback: failedView !== null,
    qualifiedPixels: prepared?.plan.qualifiedPixels ?? 0, inspections: prepared?.plan.inspections ?? 0,
    sourceIndexBuilds: currentSource?.status().indexBuilds ?? 0 });
  const retirements = new Set();
  const idle = () => { if (closed) throw Error('Point seed resource closed'); if (encoding) throw Error('Point seed resource requires idle encoder'); };
  const dropPlan = () => { prepared?.close(); prepared = null; currentSource = null; failedView = null; };
  const retire = texture => {
    const job = Promise.resolve().then(() => device.queue.onSubmittedWorkDone()).catch(() => {}).then(() => texture.destroy());
    retirements.add(job); job.finally(() => retirements.delete(job)); return job;
  };
  function ensureTarget(width, height) {
    if (![width, height].every(n => Number.isSafeInteger(n) && n > 0 && n <= (device.limits?.maxTextureDimension2D ?? 8192)))
      throw RangeError('Point seed target dimensions');
    if (target?.width === width && target.height === height) return target;
    const texture = device.createTexture({ label: 'primary-point-seed', size: [width, height], format: 'rgba32float', usage: 1 | 4 | 8 | 16 });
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
      let source = enabled && requestToken === token && mono ? pointSource?.source : null;
      let inputs = source ? { generation: source.generation, frame: pointSource.frame, uniforms } : null;
      if (!source) dropPlan();
      else if (matchesFailedView(failedView, source, pointSource.frame, uniforms)) {
        // Retry only after a source/view change, not on every animation/AA frame.
        source = null; inputs = null;
      }
      else if (source !== currentSource || !source.matchesPrepared(prepared, inputs)) {
        dropPlan();
        const start = now();
        currentSource = source;
        try {
          prepared = source.prepareView({ frame: pointSource.frame, uniforms,
            // Bound optional work; unsupported pixels still use canonical Trace.
            plannerOptions: { maxLeaves: 16, coveragePhases: [0, 1, 2, 3, 4] } });
        } catch {
          failedView = failedViewSnapshot(source, pointSource.frame, uniforms);
          preparationFailures++;
          source = null; inputs = null;
        }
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
    getComparisonTarget(encoder) {
      if (closed || !encoding || encoder !== encoding || !target) throw Error('Point seed comparison encoder mismatch');
      return target.texture;
    },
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
