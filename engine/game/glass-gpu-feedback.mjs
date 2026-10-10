// One small readback: published header, published pose, root flag, surface status.
export const GLASS_FEEDBACK_BYTES = 112;
export const GLASS_FEEDBACK_OFFSETS = Object.freeze({ header: 0, pose: 32, root: 80, surface: 84 });

export function decodeGlassGpuFeedback(data, { expectedModel = 1, geometricNodeCapacity = 4096 } = {}) {
  if (expectedModel !== 1 && expectedModel !== 2) throw new RangeError('Invalid expected liquid model');
  if (!Number.isInteger(geometricNodeCapacity) || geometricNodeCapacity < 8 || geometricNodeCapacity > 262144) {
    throw new RangeError('Invalid geometric feedback capacity');
  }
  if (!(data instanceof ArrayBuffer) || data.byteLength !== GLASS_FEEDBACK_BYTES) {
    throw new RangeError('Invalid glass feedback buffer');
  }
  const words = new Uint32Array(data), floats = new Float32Array(data);
  const rootFlags = words[20], surfaceFlags = words[21];
  if (rootFlags || surfaceFlags) {
    const surfaceStatus = Object.freeze(Array.from(words.slice(21, 25)));
    const publishedHeader = Object.freeze(Array.from(floats.slice(0, 8)));
    const error = new Error(`GPU liquid update rejected (root=${rootFlags}, surface=${surfaceFlags}); coherent view retained; surfaceStatus=[${surfaceStatus.join(',')}], publishedHeader=[${publishedHeader.join(',')}]`);
    error.rootFlags = rootFlags;
    error.surfaceStatus = surfaceStatus;
    error.publishedHeader = publishedHeader;
    throw error;
  }
  const [version, enabled, nx, ny, nz, iso, poseEnabled, reserved] = floats;
  const geometric = expectedModel === 2;
  if (version !== expectedModel || enabled !== 1 || poseEnabled !== 1 || reserved !== 0
    || ![nx, ny, nz].every(n => Number.isInteger(n) && n >= 2 && n <= (geometric ? 64 : 1024))
    || nx * ny * nz > (geometric ? geometricNodeCapacity : 1048576) || !Number.isFinite(iso)
    || (geometric ? Math.abs(iso) >= 1e30 : iso <= 0)) {
    throw new Error(`GPU liquid field has no valid published header for the expected model ${expectedModel}: header=[${Array.from(floats.slice(0, 8)).join(',')}], surface=[${Array.from(words.slice(21, 25)).join(',')}]`);
  }
  if (words[22] !== nx * ny * nz) throw new Error('GPU liquid field reconstruction is incomplete');
  return { ...decodePublishedGlassPose(floats.slice(8, 20), { geometric }), nodeCount: nx * ny * nz };
}

/** Decode the shared 48-byte published pose without renormalizing or losing clock residuals. */
export function decodePublishedGlassPose(pose, { geometric = false } = {}) {
  if (!(pose instanceof Float32Array) || pose.length !== 12) throw new Error('Invalid published glass pose');
  if (!pose.every(Number.isFinite) || !pose.slice(0, 3).every(n => Math.abs(n) <= 4096)
    || pose[3] !== 0 || pose[10] !== 0 || pose[11] !== 0) throw new Error('Invalid published glass pose');
  const norm2 = pose[4] ** 2 + pose[5] ** 2 + pose[6] ** 2 + pose[7] ** 2;
  const clock = pose[8] + pose[9];
  const clockResidualBound = Math.max(Math.fround(1e-30), Math.fround(pose[8] * 2 ** -23));
  if (Math.abs(norm2 - 1) > 2e-5 || pose[8] < 0 || Math.abs(pose[9]) > clockResidualBound
    || clock < 0 || !Number.isFinite(clock) || (geometric && Math.abs(clock) >= 1e30)) {
    throw new Error('Invalid published glass orientation or clock');
  }
  return {
    position: { x: pose[0], y: pose[1], z: pose[2] },
    orientation: { x: pose[4], y: pose[5], z: pose[6], w: pose[7] },
    clock,
  };
}
