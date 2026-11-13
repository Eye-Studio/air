/** Experimental finite-primary volume ABI. Not registered or enabled by a host. */
export const AERIAL_VOLUME_TEXELS_PER_NODE = 2;
export const AERIAL_VOLUME_BYTES_PER_NODE = 32;

function positiveInteger(value, name) {
  if (!Number.isSafeInteger(value) || value < 1) throw RangeError(`Invalid ${name}`);
  return value;
}

export function createAerialVolumeLayout({ width, height, tilePixels, depthSegments,
  farDistance, depthScale, maxTextureDimension3D, maxBytes }) {
  for (const [name, value] of Object.entries({ width, height, tilePixels,
    depthSegments, maxTextureDimension3D, maxBytes })) positiveInteger(value, name);
  if (width > 2 ** 24 || height > 2 ** 24 || tilePixels > 0xffffffff
      || depthSegments >= 0xffffffff) throw RangeError('Viewport outside shader integer domain');
  if (!(Number.isFinite(farDistance) && farDistance > 0
      && Number.isFinite(depthScale) && depthScale > 0)) throw RangeError('Invalid depth domain');
  // Keep parameters identical to an eventual f32 upload; exclude FTZ-sensitive domains.
  farDistance = Math.fround(farDistance);
  depthScale = Math.fround(depthScale);
  const logRange = Math.fround(Math.log1p(farDistance / depthScale));
  if (!Number.isFinite(logRange) || !(logRange > 0)
      || ![farDistance, depthScale, farDistance / depthScale].every(value =>
        Number.isFinite(Math.fround(value)) && Math.fround(value) >= 2 ** -126))
    throw RangeError('Depth domain outside f32 range');
  // Nodes include both view edges and both depth endpoints; no half-cell extrapolation.
  const columns = Math.ceil((width - 1) / tilePixels) + 1;
  const rows = Math.ceil((height - 1) / tilePixels) + 1;
  const slices = depthSegments + 1;
  const textureWidth = columns * AERIAL_VOLUME_TEXELS_PER_NODE;
  const bytes = columns * rows * slices * AERIAL_VOLUME_BYTES_PER_NODE;
  if (![columns, rows, slices, textureWidth, bytes].every(Number.isSafeInteger)
      || Math.max(textureWidth, rows, slices) > maxTextureDimension3D
      || bytes > maxBytes) throw RangeError('Aerial volume exceeds resource budget');
  return Object.freeze({ width, height, columns, rows, slices, depthSegments,
    textureWidth, bytes, farDistance, depthScale, logRange });
}

export function aerialVolumeDepth(layout, slice) {
  if (!Number.isFinite(slice) || slice < 0 || slice > layout.depthSegments)
    throw RangeError('Slice outside volume');
  if (slice === 0) return 0;
  if (slice === layout.depthSegments) return layout.farDistance;
  return layout.depthScale * Math.expm1(layout.logRange * slice / layout.depthSegments);
}

export function aerialVolumeSlice(layout, distance) {
  // Out-of-domain queries must use canonical transport, never a clamped last slice.
  if (!Number.isFinite(distance) || distance < 0 || distance > layout.farDistance) return null;
  if (distance === layout.farDistance) return layout.depthSegments;
  return Math.log1p(distance / layout.depthScale) / layout.logRange * layout.depthSegments;
}

export function aerialVolumeViewNode(layout, x, y) {
  if (![x, y].every(Number.isFinite) || x < 0 || y < 0
      || x > layout.width - 1 || y > layout.height - 1) return null;
  return [layout.width === 1 ? 0 : x / (layout.width - 1) * (layout.columns - 1),
    layout.height === 1 ? 0 : y / (layout.height - 1) * (layout.rows - 1)];
}
