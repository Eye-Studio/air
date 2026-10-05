// GPU materializer ABI: bulk count, film count, total count, rejection (0 or 2).
export function validateLiquidRenderCounts(counts, usage, forbidden = []) {
  if (counts === undefined) return false;
  if (!counts || counts.size !== 16 || !(counts.usage & usage.STORAGE)
    || !(counts.usage & usage.COPY_SRC) || forbidden.includes(counts)) {
    throw new RangeError('liquid render counts require distinct 16-byte GPU materializer storage');
  }
  return true;
}

/** Seal GPU counts into this submission's private uniform before its first pass.
 * Topology consumes rejection at its reserved control.w; geometry at budget.w
 * (2 is invalid). Dynamic bulk inputs cannot use legacy render-tags mode.
 */
export function snapshotLiquidBulkCount(encoder, counts, uniform, topology = false) {
  encoder.copyBufferToBuffer(counts, 0, uniform, 0, 4);
  encoder.copyBufferToBuffer(counts, 12, uniform, topology ? 12 : 44, 4);
}
