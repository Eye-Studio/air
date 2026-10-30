/** Explicit QA capture only; never called by ordinary frame scheduling. */
export async function readFxDiagnostics({ device, getTarget, signal, timeoutMs = 15000,
  bufferUsage = globalThis.GPUBufferUsage, mapMode = globalThis.GPUMapMode } = {}) {
  if (!device || typeof getTarget !== 'function' || !Number.isSafeInteger(timeoutMs)
    || timeoutMs < 1 || timeoutMs > 30000 || !bufferUsage || !mapMode) throw TypeError('FX capture ports');
  signal?.throwIfAborted();
  const target = getTarget();
  const { texture, width, height, generation, format } = target;
  if (!texture || format !== 'rgba16float' || !Number.isSafeInteger(width) || !Number.isSafeInteger(height)
    || width < 1 || height < 1 || !Number.isSafeInteger(generation) || generation < 0) throw Error('FX capture target');
  const bytesPerRow = Math.ceil(width * 8 / 256) * 256, bytes = bytesPerRow * height;
  if (!Number.isSafeInteger(bytes) || bytes > 32 * 1024 * 1024
    || bytes > device.limits.maxBufferSize) throw Error('FX capture transfer budget');
  let buffer, mapped = false, timer, rejectAbort, scopeOpen = false;
  const cancelled = new Promise((_, reject) => { rejectAbort = reject; });
  const onAbort = () => rejectAbort(signal.reason || Error('FX capture aborted'));
  signal?.addEventListener('abort', onAbort, { once: true });
  timer = setTimeout(() => rejectAbort(Error('FX capture timeout')), timeoutMs);
  try {
    signal?.throwIfAborted();
    device.pushErrorScope('validation'); scopeOpen = true;
    buffer = device.createBuffer({ label: 'qa-fx-readback', size: bytes,
      usage: bufferUsage.COPY_DST | bufferUsage.MAP_READ });
    const encoder = device.createCommandEncoder({ label: 'qa-fx-readback' });
    encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow, rowsPerImage: height }, [width, height, 1]);
    device.queue.submit([encoder.finish()]);
    const validation = device.popErrorScope(); scopeOpen = false;
    const mapping = buffer.mapAsync(mapMode.READ).then(() => { mapped = true; });
    await Promise.race([Promise.all([mapping, validation.then(error => {
      if (error) throw Error(`FX capture validation: ${error.message}`);
    })]), cancelled]);
    signal?.throwIfAborted();
    const current = getTarget();
    if (current.texture !== texture || current.generation !== generation
      || current.width !== width || current.height !== height) throw Error('FX capture generation retired');
    const data = new Uint16Array(buffer.getMappedRange().slice(0));
    return { data, width, height, generation, bytesPerRow };
  } finally {
    clearTimeout(timer); signal?.removeEventListener('abort', onAbort);
    try { if (scopeOpen) await device.popErrorScope(); }
    finally {
      try { if (mapped) buffer.unmap(); }
      finally { buffer?.destroy(); }
    }
  }
}
