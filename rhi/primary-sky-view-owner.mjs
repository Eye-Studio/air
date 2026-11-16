// OFF resource owner. No main-RHI registration or cross-frame result reuse.
const STORAGE_UNIFORM = 128 | 64; // WebGPU GPUBufferUsage.STORAGE | UNIFORM.
const identity = (value, name) => {
  if (value === null || typeof value !== 'object') throw TypeError(`${name} must be an opaque object`);
  return value;
};

/** One 16B GPU-produced value per retained view slot, group3/binding0.
 * Tokens compare identity only; they do NOT certify immutable uniform/geometry
 * bytes. Caller must preserve the scene/view inputs until actual submission.
 * acquire's returned group must be consumed on the SAME encoder, after prepare.
 * submitted() is a caller assertion AFTER queue.submit of all this frame's
 * encoders with producers before consumers. This owner cannot prove submission.
 * discard() requires abandoning those encoders (never submit them later).
 * dispose() fences only actually submitted work; close/discard the frame first.
 */
export function createPrimarySkyViewOwner({device, storageLayout, uniformLayout, emptyGroups, maxViews = 2} = {}) {
  identity(device, 'device');
  identity(storageLayout, 'storageLayout');
  identity(uniformLayout, 'uniformLayout');
  if (!Number.isInteger(maxViews) || maxViews < 1 || maxViews > 4)
    throw RangeError('maxViews must be an integer from 1 to 4');
  if (!Array.isArray(emptyGroups) || emptyGroups.length !== 2)
    throw TypeError('Two empty bind groups required');
  const empty = Array.from(emptyGroups, (group, i) => identity(group, `emptyGroups[${i}]`));
  if (typeof device.createBuffer !== 'function' || typeof device.createBindGroup !== 'function'
      || typeof device.queue?.onSubmittedWorkDone !== 'function')
    throw TypeError('GPU device allocation and queue fence methods required');
  const slots = Array(maxViews).fill(null);
  let frame = null, disposing = false, disposal;
  const open = () => {
    if (disposing) throw Error('Primary sky view owner is disposing');
    if (!frame) throw Error('Begin a primary sky view frame first');
    return frame;
  };
  const slotIndex = slot => {
    if (!Number.isInteger(slot) || slot < 0 || slot >= maxViews)
      throw RangeError('Primary sky view slot out of bounds');
    return slot;
  };
  const request = (encoder, value) => {
    const current = open();
    identity(encoder, 'encoder');
    if (typeof encoder.beginComputePass !== 'function') throw TypeError('Compute encoder required');
    if (!value || typeof value !== 'object') throw TypeError('View request required');
    const slot = slotIndex(value.slot);
    identity(value.viewToken, 'viewToken'); identity(value.sourceToken, 'sourceToken');
    return {current, slot};
  };
  const allocate = slot => {
    if (slots[slot]) return slots[slot];
    let buffer;
    try {
      buffer = device.createBuffer({label:`Primary sky view ${slot}`, size:16, usage:STORAGE_UNIFORM});
      const entries = () => [{binding:0, resource:{buffer, offset:0, size:16}}];
      const storageGroup = device.createBindGroup({label:`Primary sky view storage ${slot}`,
        layout:storageLayout, entries:entries()});
      const uniformGroup = device.createBindGroup({label:`Primary sky view uniform ${slot}`,
        layout:uniformLayout, entries:entries()});
      return slots[slot] = {buffer, storageGroup, uniformGroup};
    } catch (error) {
      if (buffer) buffer.destroy();
      throw error;
    }
  };
  return Object.freeze({
    beginFrame(frameToken) {
      if (disposing) throw Error('Primary sky view owner is disposing');
      identity(frameToken, 'frameToken');
      if (frame) throw Error('Submit or discard the previous primary sky view frame');
      frame = {token:frameToken, entries:new Map()};
    },
    prepare(encoder, value) {
      const {current, slot} = request(encoder, value);
      const {viewToken, sourceToken, pipeline, sceneGroup} = value;
      identity(pipeline, 'pipeline'); identity(sceneGroup, 'sceneGroup');
      const previous = current.entries.get(slot);
      if (previous) {
        if (!previous.ready || previous.encoder !== encoder || previous.viewToken !== viewToken
            || previous.sourceToken !== sourceToken || previous.pipeline !== pipeline
            || previous.sceneGroup !== sceneGroup)
          throw Error('Primary sky view slot already used with a different or failed preparation');
        return slots[slot].uniformGroup;
      }
      const resources = allocate(slot);
      const entry = {encoder, viewToken, sourceToken, pipeline, sceneGroup, ready:false};
      current.entries.set(slot, entry);
      let pass;
      try {
        pass = encoder.beginComputePass({label:`Primary sky view prepare ${slot}`});
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, sceneGroup);
        pass.setBindGroup(1, empty[0]);
        pass.setBindGroup(2, empty[1]);
        pass.setBindGroup(3, resources.storageGroup);
        pass.dispatchWorkgroups(1, 1, 1);
      } catch (error) {
        // Encoding may already contain commands. Only discard can reopen it.
        if (pass) { try { pass.end(); } catch {} }
        throw error;
      }
      pass.end();
      entry.ready = true;
      return resources.uniformGroup;
    },
    acquire(value) {
      const {current, slot} = request(value?.encoder, value);
      const prepared = current.entries.get(slot);
      if (!prepared?.ready || prepared.encoder !== value.encoder
          || prepared.viewToken !== value.viewToken || prepared.sourceToken !== value.sourceToken)
        throw Error('Exact current-frame primary sky view preparation required');
      return slots[slot].uniformGroup;
    },
    submitted() {
      const current = open();
      if ([...current.entries.values()].some(entry => !entry.ready))
        throw Error('Discard a failed primary sky view encoding');
      frame = null;
    },
    discard() { open(); frame = null; },
    dispose() {
      if (disposal) return disposal;
      if (frame) throw Error('Submit or discard the primary sky view frame before disposal');
      disposing = true;
      // A failed fence rejects without premature destruction; no unsafe retry.
      disposal = Promise.resolve().then(() => device.queue.onSubmittedWorkDone()).then(() => {
        const errors = [];
        for (const resource of slots) if (resource) {
          try { resource.buffer.destroy(); } catch (error) { errors.push(error); }
        }
        slots.fill(null);
        if (errors.length) throw new AggregateError(errors, 'Primary sky view destruction failed');
      });
      return disposal;
    },
  });
}
