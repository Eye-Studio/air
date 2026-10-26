(function () {
  const MAP_WRITE = globalThis.GPUBufferUsage?.MAP_WRITE ?? 0x0002;
  const COPY_SRC = globalThis.GPUBufferUsage?.COPY_SRC ?? 0x0004;
  const MAP_MODE_WRITE = globalThis.GPUMapMode?.WRITE ?? 0x0002;

  function isAligned(value) {
    return Number.isSafeInteger(value) && value >= 0 && value % 4 === 0;
  }

  function createMappedUploadPool(device, { maxBuffers = 12, maxBytes = 33554432, onFailure = null } = {}) {
    if (!device || typeof device.createBuffer !== 'function') {
      throw new TypeError('Mapped upload pool requires a GPU device');
    }
    if (!Number.isSafeInteger(maxBuffers) || maxBuffers < 1) {
      throw new RangeError('maxBuffers must be a positive integer');
    }
    if (!isAligned(maxBytes) || maxBytes < 4) {
      throw new RangeError('maxBytes must be an aligned positive integer');
    }
    if (onFailure !== null && typeof onFailure !== 'function') throw new TypeError('onFailure must be a function');

    let disposed = false;
    let disabled = false;
    let liveBytes = 0;
    const available = [];
    const live = new Set();
    const pendingByEncoder = new Map();
    let uploads = 0, busy = 0, failures = 0;

    function removeAvailable(slot) {
      const index = available.indexOf(slot);
      if (index >= 0) available.splice(index, 1);
    }

    function destroySlot(slot) {
      if (!slot || slot.destroyed) return;
      slot.destroyed = true;
      slot.generation += 1;
      removeAvailable(slot);
      live.delete(slot);
      liveBytes -= slot.size;
      try { slot.buffer.destroy(); } catch (_) { /* already lost */ }
    }

    function disableAndFree(error) {
      const report = !disabled;
      if (report) failures++;
      disabled = true;
      // Other encoders may still contain valid, not-yet-submitted copies.
      const reserved = new Set([...pendingByEncoder.values()].flat());
      for (const slot of [...live]) if (!reserved.has(slot)) destroySlot(slot);
      available.length = 0;
      if (report && onFailure) { try { onFailure(error); } catch (_) { /* Diagnostics cannot break fallback. */ } }
    }

    function acquireSlot(byteLength) {
      for (let i = 0; i < available.length; i++) {
        if (available[i].size >= byteLength) return available.splice(i, 1)[0];
      }
      if (live.size >= maxBuffers || liveBytes + byteLength > maxBytes) return null;
      let buffer;
      try {
        buffer = device.createBuffer({
          size: byteLength,
          usage: MAP_WRITE | COPY_SRC,
          mappedAtCreation: true,
        });
      } catch (_) {
        return null;
      }
      if (!buffer) return null;
      const slot = { buffer, size: byteLength, destroyed: false, generation: 0 };
      live.add(slot);
      liveBytes += byteLength;
      return slot;
    }

    function probeBatch(byteLengths) {
      if (!Array.isArray(byteLengths) || byteLengths.some(size => !isAligned(size) || size === 0)) {
        throw new TypeError('Upload batch requires nonempty aligned byte lengths');
      }
      if (disposed || disabled || byteLengths.length > maxBuffers
        || byteLengths.reduce((sum,size)=>sum+size,0) > maxBytes) return 'bypass';
      // Predict the same first-fit choices as upload, without touching ownership.
      const free = available.map(slot=>slot.size);
      let count = live.size, bytes = liveBytes;
      for (const size of byteLengths) {
        const index = free.findIndex(capacity=>capacity>=size);
        if (index >= 0) { free.splice(index,1); continue; }
        if (count >= maxBuffers || bytes + size > maxBytes) {
          // An idle but incompatible/fragmented pool cannot become ready by waiting.
          return live.size === available.length ? 'bypass' : 'busy';
        }
        count++;bytes+=size;
      }
      return 'ready';
    }

    function upload(encoder, destination, destinationOffset, dataArrayBufferView) {
      if (!encoder || typeof encoder.copyBufferToBuffer !== 'function') {
        throw new TypeError('upload requires a command encoder');
      }
      if (!destination || !Number.isSafeInteger(destination.size) || destination.size < 0) {
        throw new TypeError('upload requires a destination GPU buffer');
      }
      if (!ArrayBuffer.isView(dataArrayBufferView)) {
        throw new TypeError('upload requires an ArrayBuffer view');
      }
      const byteLength = dataArrayBufferView.byteLength;
      if (byteLength === 0) throw new RangeError('upload payload must be nonempty');
      if (!isAligned(byteLength)) throw new RangeError('upload payload must be 4-byte aligned');
      if (!isAligned(destinationOffset)) throw new RangeError('destinationOffset must be 4-byte aligned');
      if (destinationOffset + byteLength > destination.size) {
        throw new RangeError('upload exceeds destination bounds');
      }
      if (disposed || disabled) return false;

      const slot = acquireSlot(byteLength);
      if (!slot) { busy++; return false; }

      try {
        const mapped = slot.buffer.getMappedRange(0, byteLength);
        new Uint8Array(mapped).set(
          new Uint8Array(dataArrayBufferView.buffer, dataArrayBufferView.byteOffset, byteLength),
        );
        slot.buffer.unmap();
        encoder.copyBufferToBuffer(slot.buffer, 0, destination, destinationOffset, byteLength);
      } catch (error) {
        destroySlot(slot);
        disableAndFree(error);
        return false;
      }

      let pending = pendingByEncoder.get(encoder);
      if (!pending) {
        pending = [];
        pendingByEncoder.set(encoder, pending);
      }
      pending.push(slot);
      uploads++;
      return true;
    }

    function afterSubmit(encoder) {
      if (disposed) return;
      const pending = pendingByEncoder.get(encoder);
      if (!pending) return;
      pendingByEncoder.delete(encoder);
      if (disabled) {
        for (const slot of pending) destroySlot(slot);
        return;
      }

      for (const slot of pending) {
        if (slot.destroyed) continue;
        const generation = slot.generation;
        let mapPromise;
        try {
          mapPromise = slot.buffer.mapAsync(MAP_MODE_WRITE);
        } catch (error) {
          disableAndFree(error);
          return;
        }
        Promise.resolve(mapPromise).then(
          () => {
            if (disposed || disabled || slot.destroyed || slot.generation !== generation) return;
            available.push(slot);
          },
          error => {
            if (disposed || slot.destroyed) return;
            disableAndFree(error);
          },
        );
      }
    }

    function abort(encoder) {
      const pending = pendingByEncoder.get(encoder);
      if (!pending) return;
      pendingByEncoder.delete(encoder);
      for (const slot of pending) destroySlot(slot);
    }

    function dispose() {
      if (disposed) return;
      disposed = true;
      disabled = true;
      for (const slot of [...live]) destroySlot(slot);
      available.length = 0;
      pendingByEncoder.clear();
    }

    return { upload, afterSubmit, abort, dispose, probeBatch,
      snapshot: () => Object.freeze({uploads,busy,failures,disabled,disposed,buffers:live.size,
        bytes:liveBytes,available:available.length,unsubmitted:[...pendingByEncoder.values()].reduce((sum,slots)=>sum+slots.length,0)}),
    };
  }

  window.EngineMappedUploadPool = Object.freeze({ createMappedUploadPool });
})();
