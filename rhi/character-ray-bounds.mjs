/** Bounds occupy only the unused final float of eight existing triangle records. */
export function createCharacterRayBoundsPacker(layout) {
  if (layout?.stride !== 16 || layout.padding !== 15 || layout.minimumTriangles !== 8
    || !Number.isInteger(layout.marker) || layout.marker <= 1 || layout.marker >= 2 ** 24) throw TypeError('Character ray bounds layout');
  const { stride, padding, minimumTriangles, marker } = layout;
  return function pack(target, count) {
    if (!(target instanceof Float32Array)) throw TypeError('Character ray packet must be f32');
    const markerIndex = 6 * stride + padding;
    if (markerIndex < target.length) target[markerIndex] = 0;
    if (!Number.isSafeInteger(count) || count < minimumTriangles || count * stride > target.length) return false;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let triangle = 0; triangle < count; triangle++) {
      for (let corner = 0; corner < 3; corner++) for (let axis = 0; axis < 3; axis++) {
        const value = target[triangle * stride + corner * 3 + axis];
        if (!Number.isFinite(value)) return false;
        lo[axis] = Math.min(lo[axis], value); hi[axis] = Math.max(hi[axis], value);
      }
    }
    for (let axis = 0; axis < 3; axis++) {
      target[axis * stride + padding] = lo[axis];
      target[(axis + 3) * stride + padding] = hi[axis];
    }
    target[7 * stride + padding] = count;
    target[markerIndex] = marker;
    return true;
  };
}
