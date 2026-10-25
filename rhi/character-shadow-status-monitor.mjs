// Scalar recovery telemetry; never used to decide current-frame GPU admission.
export function createCharacterShadowStatusMonitor(device, {
  onFailure, now = () => performance.now(), intervalMs = 250,
} = {}) {
  if (!device?.createBuffer || !device.queue?.onSubmittedWorkDone) throw TypeError('GPU status monitor device');
  if (typeof onFailure !== 'function' || typeof now !== 'function') throw TypeError('GPU status monitor callbacks');
  if (!Number.isFinite(intervalMs) || intervalMs < 0) throw RangeError('GPU status monitor interval');
  const slots = [], queued = new Map(), used = new WeakSet();
  let nextSampleAt = -Infinity, lastClock = -Infinity, closing = false, disposed = false;
  let failed = false, lost = false, disposal = null, samples = 0, rejected = 0, lastStatus = null;
  if (device.lost) Promise.resolve(device.lost).then(() => { lost = true; }, () => {});

  function fail(error) {
    if (closing || failed) return;
    failed = true;
    try {
      // A notification must not turn into an unhandled rejection or fire twice.
      Promise.resolve(onFailure(error)).catch(() => {});
    } catch { /* Notification is advisory; failure remains latched. */ }
  }
  function encode(encoder, status) {
    if (closing || failed) return false;
    if (!encoder || typeof encoder.copyBufferToBuffer !== 'function') throw TypeError('GPU status encoder');
    if (used.has(encoder)) throw Error('GPU status encoder already sampled');
    if (!Number.isSafeInteger(status?.size) || status.size < 4 || (status.usage & 4) !== 4) {
      throw TypeError('GPU status source requires COPY_SRC');
    }
    const time = now();
    if (!Number.isFinite(time) || time < lastClock) throw RangeError('GPU status monotonic clock');
    lastClock = time;
    if (time < nextSampleAt) return false;
    let slot = slots.find(item => item.state === 'idle');
    if (!slot && slots.length < 3) {
      slot = { buffer: device.createBuffer({ label: 'character-shadow-status-readback', size: 4, usage: 1 | 8 }),
        state: 'idle', work: null };
      slots.push(slot);
    }
    if (!slot) return false;
    slot.state = 'queued';
    queued.set(encoder, slot);
    try { encoder.copyBufferToBuffer(status, 0, slot.buffer, 0, 4); }
    catch (error) { queued.delete(encoder); slot.state = 'idle'; throw error; }
    used.add(encoder);
    nextSampleAt = time + intervalMs;
    return true;
  }
  function afterSubmit(encoder) {
    const slot = queued.get(encoder);
    if (!slot) return;
    queued.delete(encoder);
    slot.state = 'mapping';
    slot.work = Promise.resolve().then(async () => {
      let mapped = false;
      try {
        await slot.buffer.mapAsync(1, 0, 4);
        mapped = true;
        const range = slot.buffer.getMappedRange(0, 4);
        if (range.byteLength !== 4) throw Error('GPU status readback size');
        const word = new Uint32Array(range)[0];
        if (!closing) {
          samples++;
          lastStatus = word;
          if (word !== 0) { rejected++; fail(Error(`Character GPU refit status rejected: ${word}`)); }
        }
      } catch (error) { fail(error); }
      finally {
        if (mapped) {
          try { slot.buffer.unmap(); } catch (error) { fail(error); }
        }
        slot.state = 'idle';
      }
    });
  }
  function abort(encoder) {
    const slot = queued.get(encoder);
    if (!slot) return;
    queued.delete(encoder);
    slot.state = 'idle';
  }
  function dispose() {
    if (disposal) return disposal;
    closing = true;
    if (queued.size) return Promise.reject(Error('GPU status queued encoder must submit or abort'));
    const attempt = Promise.resolve().then(async () => {
      await Promise.all(slots.map(slot => slot.work));
      if (!lost) await device.queue.onSubmittedWorkDone();
      for (const slot of slots) slot.buffer.destroy();
      disposed = true;
    });
    disposal = attempt;
    attempt.catch(() => { if (disposal === attempt) disposal = null; });
    return attempt;
  }
  return Object.freeze({ encode, afterSubmit, abort, dispose, getSnapshot: () => Object.freeze({
    state: disposed ? 'disposed' : closing ? 'closing' : failed ? 'failed' : 'active',
    pending: slots.filter(slot => slot.state !== 'idle').length,
    buffers: slots.length, samples, rejected, lastStatus, intervalMs,
  }) });
}
