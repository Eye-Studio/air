import { createProRayProjection } from './pro-ray-projection.mjs';

const result = (accepted, reason) => Object.freeze({ accepted, reason });
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const typed = (v, type) => ArrayBuffer.isView(v)
  && Object.prototype.toString.call(v) === `[object ${type}]`;
const patchValidation = new WeakMap();

function validatedPatch(metadata, source) {
  const cacheable = typeof metadata === 'object' && Object.isFrozen(metadata)
    && Object.hasOwn(metadata, 'revision')
    && Number.isSafeInteger(metadata.revision) && metadata.revision >= 0;
  if (!cacheable) return regularPatch(source);
  const cached = patchValidation.get(metadata);
  if (cached && cached.source === source) return cached.valid;
  const valid = regularPatch(source);
  patchValidation.set(metadata, { source, valid });
  return valid;
}

function regularPatch(p) {
  if (!p || typeof p !== 'object' || Array.isArray(p)
      || p.kind === 'regional-terrain-collection' || 'patches' in p || 'entries' in p) return false;
  const { cells, count, spacing, halfExtent, minX, minZ, maxX, maxZ } = p.grid ?? {};
  if (!Number.isSafeInteger(cells) || cells < 1 || cells > 512
      || (cells & (cells - 1)) !== 0 || count !== cells + 1
      || !Number.isFinite(spacing) || spacing < 1e-6 || cells * spacing > 8192
      || halfExtent !== cells * spacing / 2 || !Number.isFinite(minX) || !Number.isFinite(minZ)
      || maxX !== minX + cells * spacing || maxZ !== minZ + cells * spacing) return false;
  const { positions, indices, vertexCount, triangleCount } = p.mesh ?? {};
  if (!typed(positions, 'Float64Array') || !typed(indices, 'Uint32Array')
      || vertexCount !== count ** 2 || triangleCount !== 2 * cells ** 2
      || positions.length !== vertexCount * 3 || indices.length !== triangleCount * 3) return false;
  const axes = ['origin', 'east', 'up', 'south'].map(name => {
    const v = p.frame?.[name];
    return v && [v.x, v.y, v.z];
  });
  if (!axes.every(v => v?.every(Number.isFinite))) return false;
  for (let i = 1; i < 4; i++) for (let j = i; j < 4; j++)
    if (Math.abs(dot(axes[i], axes[j]) - Number(i === j)) > 1e-10) return false;
  for (let z = 0; z < count; z++) for (let x = 0; x < count; x++) {
    const i = (z * count + x) * 3;
    if (positions[i] !== minX + x * spacing || !Number.isFinite(positions[i + 1])
        || positions[i + 2] !== minZ + z * spacing) return false;
    if (x < cells && z < cells) {
      const a = z * count + x, b = a + 1, c = a + count;
      const expected = [a, c, b, b, c, c + 1], offset = (z * cells + x) * 6;
      if (!expected.every((v, k) => indices[offset + k] === v)) return false;
    }
  }
  return true;
}

/** Coverage admission ONLY: no normal/edge/F32-tie or full-world authority.
 * Metadata's producer-certified conservative positional bound has a fixed
 * initial 1e-4 metre budget. This never caps tMax or elides global roots.
 * Returned primitives are an immutable assessment snapshot, not a live lease.
 * Frozen, revisioned metadata permits caching the source scan. Metadata/source
 * must remain immutable within that revision; this cache is NOT freshness proof.
 */
export function assessTerrainPrimaryAdmission(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    return result(false, 'invalid-input');
  const { projectionOptions: o, meshMetadata: m, scenePatch } = input;
  if (!m || m.source !== scenePatch) return result(false, 'source-mismatch');
  if (!validatedPatch(m, scenePatch)) return result(false, 'single-regular-patch-required');
  if (m.lod !== 0) return result(false, 'lod-zero-required');
  if (!Number.isFinite(m.errorMeters) || m.errorMeters < 0 || m.errorMeters > 1e-4)
    return result(false, 'positional-error-budget');
  if (!o || typeof o !== 'object' || Array.isArray(o)) return result(false, 'invalid-projection');
  if (o.depthMode !== 'reverse') return result(false, 'reverse-depth-required');
  if (o.far !== Infinity) return result(false, 'infinite-far-required');
  try {
    createProRayProjection(o);
  } catch (error) {
    if (!(error instanceof TypeError || error instanceof RangeError)) throw error;
    return result(false, 'invalid-projection');
  }

  // Enclose the ENTIRE framebuffer (not a crop), subtracting active-eye offset
  // before centering. Two extra pixels and 1e-4 relative slack generously cover
  // pixel/coverage/UV/scale rounding. Wider inactive regions only reduce admission.
  const { width, height, eyeOffsetX, framebufferWidth, framebufferHeight } = o.view;
  const [dx, dy] = o.coverageOffset;
  const scale = Math.tan(o.fovDegrees * Math.PI / 360) * (1 + 1e-4);
  const a = (Math.max(Math.abs(-eyeOffsetX - width / 2 + dx),
    Math.abs(framebufferWidth - eyeOffsetX - width / 2 + dx)) + 2) / height * scale;
  const b = (Math.max(Math.abs(-height / 2 + dy),
    Math.abs(framebufferHeight - height / 2 + dy)) + 2) / height * scale;
  // createProRayProjection permits Gram-matrix error <=1e-6. Bound numerator
  // from below and norm from above rather than assuming an exactly unit basis.
  const e = 1e-6;
  const numerator = 1 - e * (1 + a + b);
  const norm = Math.sqrt((1 + e) * (1 + a * a + b * b) + 2 * e * (a + b + a * b));
  const minCos = numerator / norm * (1 - 1e-4);
  const maxNear = 0.5 * Math.fround(1e-4) * minCos;
  if (!(Number.isFinite(maxNear) && maxNear > 0
      && Math.max(o.near, Math.fround(o.near)) <= maxNear))
    return result(false, 'near-clips-terrain-floor');
  return result(true, 'coverage-only');
}
