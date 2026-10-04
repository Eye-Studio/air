/** Bounded 48B rigid-reaction feedback snapshot queue. No submit, upload or particle readback. */

const FEEDBACK_BYTES = 48;
const USAGE = Object.freeze({ COPY_SRC: 4, COPY_DST: 8, MAP_READ: 1 });
const MAP_READ_MODE = 1;
const quietDestroy = b => { try { b?.destroy?.(); } catch { /* dispose/mapping race */ } };

export const LiquidRigidFeedbackQueueAbi = Object.freeze({
  FEEDBACK_BYTES,
  DEFAULT_CAPACITY: 3,
});

function requirePositiveU32(value, name) {
  if (!Number.isInteger(value) || value < 1 || value > 0xffffffff)
    throw new RangeError(`liquid rigid feedback ${value} ${name}`);
}

function requireCapacity(capacity) {
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 64)
    throw new RangeError('liquid rigid feedback capacity');
}

function generationKey(ownerGeneration, bodyGeneration) {
  return `${ownerGeneration >>> 0}:${bodyGeneration >>> 0}`;
}

function decodeSnapshot(bytes, expectedFrameId) {
  if (!(bytes instanceof ArrayBuffer) && !ArrayBuffer.isView(bytes))
    throw new TypeError('liquid rigid feedback snapshot bytes');
  const raw = bytes instanceof ArrayBuffer
    ? bytes.slice(0, FEEDBACK_BYTES)
    : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + FEEDBACK_BYTES);
  if (raw.byteLength < FEEDBACK_BYTES)
    throw new RangeError('liquid rigid feedback snapshot size');
  const floats = new Float32Array(raw, 0, 12);
  const words = new Uint32Array(raw, 0, 12);
  for (const index of [0, 1, 2, 4, 5, 6]) {
    if (!Number.isFinite(floats[index]))
      throw new RangeError('liquid rigid feedback impulse not finite');
  }
  if (floats[3] !== 0 || floats[7] !== 0)
    throw new RangeError('liquid rigid feedback impulse padding');
  const frameId = words[8] >>> 0;
  const accepted = words[9] >>> 0;
  if (frameId !== (expectedFrameId >>> 0))
    throw new RangeError('liquid rigid feedback frameId mismatch');
  if (accepted !== 0 && accepted !== 1)
    throw new RangeError('liquid rigid feedback accepted flag');
  if (words[10] !== 1 || words[11] !== 0)
    throw new RangeError('liquid rigid feedback moment version or reserved metadata');
  if (accepted === 0) {
    for (const index of [0, 1, 2, 4, 5, 6]) {
      if (floats[index] !== 0)
        throw new RangeError('liquid rigid feedback rejected nonzero impulse');
    }
  }
  return Object.freeze({
    frameId,
    accepted: accepted === 1,
    momentReference: 'solver-origin-v1',
    linear: Object.freeze([floats[0], floats[1], floats[2]]),
    angular: Object.freeze([floats[4], floats[5], floats[6]]),
  });
}

/**
 * @param {GPUDevice} device
 * @param {{capacity?:number,bufferUsage?:object,mapModeRead?:number}} [options]
 */
export function createLiquidRigidFeedbackQueue(device, options = {}) {
  if (!device || typeof device.createBuffer !== 'function')
    throw new TypeError('liquid rigid feedback device');
  const capacity = options.capacity ?? LiquidRigidFeedbackQueueAbi.DEFAULT_CAPACITY;
  requireCapacity(capacity);
  const usage = options.bufferUsage ?? globalThis.GPUBufferUsage ?? USAGE;
  const mapMode = options.mapModeRead ?? globalThis.GPUMapMode?.READ ?? MAP_READ_MODE;
  if (mapMode !== 1)
    throw new RangeError('liquid rigid feedback mapModeRead');
  if (!Number.isInteger(usage.COPY_SRC) || !Number.isInteger(usage.COPY_DST)
    || !Number.isInteger(usage.MAP_READ))
    throw new TypeError('liquid rigid feedback bufferUsage');

  let disposed = false;
  let pending = 0;
  /** @type {Map<string,{lastFrameId:number}>} */
  const ownerAttempts = new Map();
  /** @type {Set<object>} */
  const inflight = new Set();

  const releaseSlot = (ticket) => {
    if (!ticket._occupies) return;
    ticket._occupies = false;
    pending = Math.max(0, pending - 1);
    inflight.delete(ticket);
  };

  const invalidateTicket = (ticket, reason) => {
    ticket._invalid = reason ?? new Error('liquid rigid feedback disposed');
    quietDestroy(ticket._snapshot);
    ticket._snapshot = null;
    releaseSlot(ticket);
  };

  const encodeCapture = (encoder, capture = {}) => {
    if (disposed) throw new Error('liquid rigid feedback disposed');
    if (!encoder || typeof encoder.copyBufferToBuffer !== 'function')
      throw new TypeError('liquid rigid feedback encoder');
    const { buffer, frameId, ownerGeneration, bodyGeneration, solverFrameGeneration = 1 } = capture;
    requirePositiveU32(frameId, 'frameId');
    requirePositiveU32(ownerGeneration, 'ownerGeneration');
    requirePositiveU32(bodyGeneration, 'bodyGeneration');
    requirePositiveU32(solverFrameGeneration, 'solverFrameGeneration');
    if (!buffer || !Number.isInteger(buffer.size) || buffer.size < FEEDBACK_BYTES || buffer.size % 4
      || !(buffer.usage & usage.COPY_SRC))
      throw new RangeError('liquid rigid feedback source buffer');
    if (pending >= capacity)
      throw new RangeError('liquid rigid feedback capacity');
    const key = generationKey(ownerGeneration, bodyGeneration);
    const prior = ownerAttempts.get(key);
    if (!prior && ownerAttempts.size >= 128)
      throw new RangeError('liquid rigid feedback generation capacity');
    if (prior && frameId <= prior.lastFrameId)
      throw new RangeError('liquid rigid feedback duplicate or out-of-order attempt');
    for (const open of inflight) {
      if (open.ownerGeneration === ownerGeneration
        && open.bodyGeneration === bodyGeneration
        && open.frameId === frameId)
        throw new RangeError('liquid rigid feedback duplicate or out-of-order attempt');
    }

    let snapshot;
    try {
      snapshot = device.createBuffer({
        label: `liquid rigid feedback snapshot ${ownerGeneration}:${bodyGeneration}:${frameId}`,
        size: FEEDBACK_BYTES,
        usage: usage.COPY_DST | usage.MAP_READ,
      });
    } catch (error) {
      throw error;
    }
    if (!snapshot || snapshot.size < FEEDBACK_BYTES
      || !(snapshot.usage & usage.COPY_DST) || !(snapshot.usage & usage.MAP_READ)) {
      quietDestroy(snapshot);
      throw new RangeError('liquid rigid feedback snapshot allocation');
    }

    try {
      encoder.copyBufferToBuffer(buffer, 0, snapshot, 0, FEEDBACK_BYTES);
    } catch (error) {
      quietDestroy(snapshot);
      throw error;
    }

    ownerAttempts.set(key, { lastFrameId: frameId >>> 0 });
    pending += 1;

    const ticket = {
      frameId: frameId >>> 0,
      ownerGeneration: ownerGeneration >>> 0,
      bodyGeneration: bodyGeneration >>> 0,
      solverFrameGeneration,
      hostGeneration: Object.freeze({
        ownerGeneration: ownerGeneration >>> 0,
        bodyGeneration: bodyGeneration >>> 0,
        solverFrameGeneration,
      }),
      _snapshot: snapshot,
      _occupies: true,
      _invalid: null,
      _readPromise: null,
      _result: null,
      _submitted: false,
      get ready() {
        return this._readPromise;
      },
      read() {
        if (this._readPromise) return this._readPromise;
        if (!this._submitted) return Promise.reject(new Error('liquid rigid feedback capture must be submitted before read'));
        this._readPromise = (async () => {
          if (this._result) return this._result;
          if (this._invalid) {
            releaseSlot(this);
            throw this._invalid;
          }
          if (disposed) {
            invalidateTicket(this);
            throw this._invalid;
          }
          const owned = this._snapshot;
          if (!owned || owned.destroyed)
            throw new Error('liquid rigid feedback snapshot destroyed');
          try {
            await owned.mapAsync(mapMode);
          } catch (error) {
            quietDestroy(owned);
            this._snapshot = null;
            const fatal = this._invalid
              ?? (disposed ? new Error('liquid rigid feedback disposed') : error);
            releaseSlot(this);
            throw fatal;
          }
          try {
            if (this._invalid || disposed) {
              try { owned.unmap(); } catch { /* ignore */ }
              invalidateTicket(this, this._invalid
                ?? new Error('liquid rigid feedback disposed'));
              throw this._invalid;
            }
            const mapped = owned.getMappedRange(0, FEEDBACK_BYTES);
            const copy = mapped.slice ? mapped.slice(0) : mapped;
            const bytes = copy instanceof ArrayBuffer
              ? copy
              : copy.buffer.slice(copy.byteOffset, copy.byteOffset + copy.byteLength);
            const decoded = decodeSnapshot(bytes, this.frameId);
            this._result = Object.freeze({
              ...decoded,
              ownerGeneration: this.ownerGeneration,
              bodyGeneration: this.bodyGeneration,
              solverFrameGeneration: this.solverFrameGeneration,
              hostGeneration: this.hostGeneration,
            });
            return this._result;
          } finally {
            try { owned.unmap(); } catch { /* ignore */ }
            quietDestroy(owned);
            this._snapshot = null;
            releaseSlot(this);
          }
        })();
        return this._readPromise;
      },
      cancel() {
        if (!this._occupies) return;
        invalidateTicket(this, new Error('liquid rigid feedback cancelled'));
        // An unsubmitted frame may be retried only if no later attempt depends
        // on its reservation. A requested read is treated as submitted work.
        if (!this._submitted && ownerAttempts.get(key)?.lastFrameId === frameId) {
          if (prior) ownerAttempts.set(key, prior);
          else ownerAttempts.delete(key);
        }
      },
    };
    inflight.add(ticket);
    return Object.freeze({
      frameId: ticket.frameId, ownerGeneration: ticket.ownerGeneration,
      bodyGeneration: ticket.bodyGeneration, hostGeneration: ticket.hostGeneration,
      solverFrameGeneration: ticket.solverFrameGeneration,
      get ready() { return ticket.ready; },
      read: () => ticket.read(),
      cancel: () => ticket.cancel(),
      markSubmitted: () => { ticket._submitted = true; },
    });
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    for (const ticket of [...inflight])
      invalidateTicket(ticket, new Error('liquid rigid feedback disposed'));
    ownerAttempts.clear();
    pending = 0;
  };

  return Object.freeze({
    device,
    capacity,
    get pending() { return pending; },
    encodeCapture,
    dispose,
  });
}
