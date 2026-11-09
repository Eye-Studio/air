import {buildPointSkyQueryGraph} from '../shaders/webgpu/point-sky-query-graph.mjs';
import {createWebGPUPointSkyProducer} from './webgpu-point-sky-producer.mjs';
import {createAdmittedSkyFieldConsumerWGSL} from '../shaders/webgpu/admitted-sky-field.mjs';
import {skyRadianceInputLayoutDescriptor} from './webgpu-sky-radiance-input.mjs';
import {matchesSkyIndirectFrame} from './webgpu-sky-indirect.mjs';
import {describeSkyRadianceField} from '../engine/render/sky-radiance-field-state.mjs';

function configuration(snapshot, origin) {
  const data = new Float32Array(16);
  data.set(snapshot.anchor.map((v, i) => v - origin[i]));
  data.set(snapshot.east, 4);data.set(snapshot.up, 8);data.set(snapshot.north, 12);
  if (!data.every(Number.isFinite)) throw RangeError('Point-sky config overflows F32');
  return data;
}

// Packet consistency only. The supplied policy, not this controller, qualifies
// the physical/spatial domain. In particular no new relief qualification exists.
function validateDomain(data, config, snapshot, maxDistance) {
  if (!(data instanceof Float32Array) || data.length !== 20 || !data.every(Number.isFinite))
    throw TypeError('Point-sky policy must return finite Float32Array(20) or null');
  for (const base of [0, 4, 8, 12]) for (let i = 0; i < 3; i++)
    if (data[base + i] !== config[base + i]) throw TypeError('Point-sky policy frame mismatch');
  const sunUp = snapshot.sunDirection.reduce((sum, v, i) => sum + v * snapshot.up[i], 0);
  if (data[16] !== 1 || data[11] !== Math.fround(snapshot.atmosphereDensity)
    || data[15] !== Math.fround(snapshot.atmosphereThickness)
    || data[17] < 0 || data[17] > maxDistance || data[17] > 1e6
    || data[3] < -1 || data[7] > 1 || data[3] > data[7]
    || sunUp < data[3] || sunUp > data[7] || data[18] > data[19])
    throw TypeError('Point-sky policy domain/profile mismatch');
}

/** Optional same-encoder producer -> indirect consumer. False means dispatch
 * canonical. Throws after encoding require discarding the WHOLE encoder, never
 * fallback/retry on it. Borrowed scene groups/buffers must stay immutable through
 * submission completion; geometry is the sceneBuffers exact epoch snapshot.
 */
export function createWebGPUPointSkyIndirect({device, canonical, selector, sceneLayout,
  sceneLayoutDescriptor, indirectLayout, indirectLayoutDescriptor, compile, packInput,
  bodyRadius, maxResources = 3}) {
  if (!device || typeof device.lost?.then !== 'function' || typeof compile !== 'function'
    || typeof packInput !== 'function' || !sceneLayout || !indirectLayout
    || !Array.isArray(sceneLayoutDescriptor?.entries) || !Array.isArray(indirectLayoutDescriptor?.entries)
    || !selector?.functionRange || !selector?.selectStageModuleSource || !selector?.maskStageComments
    || typeof canonical !== 'string' || !canonical.trim()
    || !Number.isFinite(bodyRadius) || bodyRadius <= 0 || !Number.isFinite(Math.fround(bodyRadius)))
    throw TypeError('Point-sky adapters, descriptors and trusted packInput required');
  if (!Number.isSafeInteger(maxResources) || maxResources < 1 || maxResources > 8)
    throw RangeError('Point-sky resource cap must be 1..8');
  const sceneDescriptor = structuredClone(sceneLayoutDescriptor);
  const indirectDescriptor = structuredClone(indirectLayoutDescriptor);
  const pending = new Map(), slots = new Set(), live = new Set(), poisoned = new WeakSet();
  const errors = [], waiters = new Set();
  let owner = null, pipeline = null, inputLayout = null, preparation = null;
  let closed = false, deviceLost = false, failure = null, disposal = null;
  device.lost.then(() => {deviceLost = true;});
  const notify = () => {for (const wake of waiters) wake();waiters.clear();};
  const assertOpen = () => {if (closed || deviceLost) throw Error('Point-sky indirect disposed or lost');};
  const prepare = () => {
    if (closed || deviceLost) return Promise.reject(Error('Point-sky indirect disposed or lost'));
    if (preparation) return preparation;
    preparation = Promise.resolve().then(async () => {
      assertOpen();
      const graph = buildPointSkyQueryGraph({canonical, selector, sceneLayout:sceneDescriptor});
      owner = createWebGPUPointSkyProducer({device, graph, selector, compile:async request => {
        assertOpen();
        const result = await compile({...request, assertOpen:() => {assertOpen();request.assertOpen();}});
        assertOpen();return result;
      },
        maxGeometry:Math.min(maxResources, 4), maxFrames:maxResources});
      await owner.prepare();assertOpen();
      const domainDescriptor = skyRadianceInputLayoutDescriptor();
      inputLayout = device.createBindGroupLayout(domainDescriptor);
      const code = createAdmittedSkyFieldConsumerWGSL({canonical, ...selector, bodyRadius});
      const result = await compile({code, entryPoint:'indirectMain', label:'point-sky-indirect', assertOpen,
        bindGroups:[sceneDescriptor, indirectDescriptor, domainDescriptor],
        layout:device.createPipelineLayout({bindGroupLayouts:[sceneLayout, indirectLayout, inputLayout]})});
      assertOpen();if (!result) throw Error('Point-sky indirect compiler returned no pipeline');
      pipeline = result;
    }).catch(error => {failure = error;throw error;});
    preparation.catch(() => {});return preparation;
  };
  const release = tickets => {
    for (const ticket of tickets) {ticket.slot.busy = false;ticket.slot.group = null;live.delete(ticket);}
    notify();
  };
  return Object.freeze({
    prepare,
    encode({encoder, descriptor, renderOrigin, maxDistance, uniforms, geometry,
      sceneGroup, indirectGroup, groupsX, groupsY}) {
      if (encoder && poisoned.has(encoder)) throw Error('Discard failed point-sky encoder; no retry allowed');
      if (closed || deviceLost || !pipeline || failure || errors.length || owner?.status().errors.length) return false;
      if (!encoder || typeof encoder.beginComputePass !== 'function' || !sceneGroup || !indirectGroup)
        throw TypeError('Point-sky encoder and consumer groups required');
      if (!Number.isSafeInteger(groupsX) || groupsX < 1 || !Number.isSafeInteger(groupsY) || groupsY < 1)
        throw TypeError('Positive indirect dispatch dimensions required');
      if (!(uniforms instanceof Float32Array) || uniforms.length !== 128 || !uniforms.every(Number.isFinite)) return false;
      const frame = uniforms.slice();
      const snapshot = describeSkyRadianceField(descriptor)?.snapshot;
      if (!snapshot || snapshot.radius !== bodyRadius || snapshot.resolution[0] !== 64 || snapshot.resolution[1] !== 32)
        return false;
      if (!Array.isArray(renderOrigin) || renderOrigin.length !== 3 || !renderOrigin.every(Number.isFinite)) return false;
      const origin = [...renderOrigin];
      if (!matchesSkyIndirectFrame({descriptor:snapshot, renderOrigin:origin}, frame,
        {renderOrigin:{x:origin[0], y:origin[1], z:origin[2]}})) return false;
      if (!Number.isFinite(maxDistance) || maxDistance < 0 || maxDistance > 1e6)
        throw TypeError('Finite bounded point-sky distance required');
      const config = configuration(snapshot, origin);
      const packed = packInput(snapshot, Object.freeze([...origin]), maxDistance, true);
      if (packed === null) return false;
      validateDomain(packed, config, snapshot, maxDistance);
      const domain = packed.slice();
      if (!geometry?.terrain?.buffer || !geometry?.relief?.buffer
        || Object.keys(geometry).length !== 2 || !Object.hasOwn(geometry, 'terrain') || !Object.hasOwn(geometry, 'relief')
        || [geometry.terrain, geometry.relief].some(g => Object.keys(g).length !== 2
          || !Object.hasOwn(g, 'buffer') || !Object.hasOwn(g, 'epoch')))
        throw TypeError('Exact sceneBuffers geometry snapshot required');
      let slot = [...slots].find(s => !s.busy);
      if (!slot && slots.size >= maxResources) return false;
      if (!slot) {slot = {busy:false, uniform:null, group:null};slots.add(slot);}
      slot.busy = true;
      // Register before calling the producer: a thrown partial prefix is still
      // pending and must remain discardable, even without a consumer bind group.
      const ticket = {slot, state:'encoding'};
      const tickets = pending.get(encoder) ?? [];tickets.push(ticket);pending.set(encoder, tickets);live.add(ticket);
      try {
        const field = owner.encode({encoder, frame, config, renderOrigin:new Float64Array(origin),
          resolution:[64, 32], terrain:geometry.terrain, relief:geometry.relief});
        if (!field) {
          tickets.pop();if (!tickets.length) pending.delete(encoder);release([ticket]);return false;
        }
        if (!slot.uniform) slot.uniform = device.createBuffer({label:'point-sky-consumer-domain', size:80,
          usage:GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST});
        device.queue.writeBuffer(slot.uniform, 0, domain);
        slot.group = device.createBindGroup({layout:inputLayout, entries:[{binding:0, resource:field.view},
          {binding:1, resource:{buffer:slot.uniform}}]});
        let pass;
        try {
          pass = encoder.beginComputePass({label:'pro-indirect-point-sky'});pass.setPipeline(pipeline);
          pass.setBindGroup(0, sceneGroup);pass.setBindGroup(1, indirectGroup);pass.setBindGroup(2, slot.group);
          pass.dispatchWorkgroups(groupsX, groupsY);pass.end();pass = null;
        } finally {if (pass) try {pass.end();} catch {}}
        ticket.state = 'encoded';return true;
      } catch (error) {ticket.state = 'invalid';poisoned.add(encoder);throw error;}
    },
    afterSubmit(encoder) {
      if (poisoned.has(encoder)) throw Error('Invalid point-sky encoder must be discarded');
      const tickets = pending.get(encoder);
      if (!tickets) return Promise.resolve();
      if (tickets.some(t => t.state !== 'encoded')) throw Error('Invalid point-sky encoder must be discarded');
      const producerDone = owner.afterSubmit(encoder);
      pending.delete(encoder);for (const t of tickets) t.state = 'submitted';
      const consumerDone = Promise.resolve().then(() => device.queue.onSubmittedWorkDone()).catch(async error => {
        errors.push(error);await device.lost;throw error;
      });
      const done = Promise.allSettled([producerDone, consumerDone]).then(results => {
        const failed = results.find(r => r.status === 'rejected');
        if (failed) throw failed.reason;
      }).finally(() => release(tickets));
      done.catch(() => {});return done;
    },
    discard(encoder) {
      owner?.discard(encoder);
      const tickets = pending.get(encoder) ?? [];pending.delete(encoder);release(tickets);
    },
    status() {
      return {ready:!!pipeline && !closed && !deviceLost && !failure && !errors.length && !owner?.status().errors.length,
        preparing:!!preparation && !pipeline && !failure && !closed, closed, deviceLost, failure,
        resourceSlots:slots.size, busySlots:[...slots].filter(s => s.busy).length,
        pendingEncoders:pending.size, liveTickets:live.size, errors:[...errors], producer:owner?.status() ?? null};
    },
    dispose() {
      if (pending.size) return Promise.reject(Error('Submit or discard point-sky encoders before disposal'));
      if (disposal) return disposal;
      closed = true;pipeline = null;
      disposal = (async () => {
        if (preparation) try {await preparation;} catch {}
        const producerDisposal = owner?.dispose();
        const drained = (async () => {while (live.size) await new Promise(resolve => waiters.add(resolve));})();
        const results = await Promise.allSettled([producerDisposal, drained]);
        for (const slot of slots) slot.uniform?.destroy();slots.clear();
        const failures = [...errors, ...results.filter(r => r.status === 'rejected').map(r => r.reason)];
        if (failures.length) throw new AggregateError(failures, 'Point-sky indirect retirement failed');
      })();
      disposal.catch(() => {});return disposal;
    },
  });
}
