// Pure graphics planning. No world acquisition, asset mutation, physics or host APIs.
const finite = (n, label) => {
  if (typeof n !== 'number' || !Number.isFinite(n)) throw TypeError(`Geometry LOD: ${label}`);
  return n;
};
const vector = (v, label) => {
  if (!v || typeof v !== 'object') throw TypeError(`Geometry LOD: ${label}`);
  return ['x', 'y', 'z'].map(k => finite(v[k], `${label}.${k}`));
};

function prepareView(view) {
  const position = vector(view?.position, 'view.position');
  const forward = vector(view?.forward, 'view.forward');
  const length = Math.hypot(...forward);
  const fov = finite(view?.verticalFovDeg, 'view.verticalFovDeg');
  const height = finite(view?.outputHeight, 'view.outputHeight');
  const near = finite(view?.near, 'view.near');
  if (!(length > 0) || !Number.isFinite(length) || Math.abs(length - 1) > 1e-6
      || !(fov > 0 && fov < 179) || !(height >= 1 && height <= 32768) || !(near > 0))
    throw RangeError('Geometry LOD: perspective view');
  return { position, forward: forward.map(v => v / length), near,
    focal: height / (2 * Math.tan(fov * Math.PI / 360)) };
}

function projectedError(center, radius, error, view) {
  if (error === 0) return 0;
  // Subtract world doubles before projection, never independently rebase to f32.
  const d = center.map((v, i) => v - view.position[i]);
  if (!d.every(Number.isFinite)) return Infinity;
  const z = d.reduce((sum, v, i) => sum + v * view.forward[i], 0);
  const pad = 64 * Number.EPSILON * (d.reduce((sum, v) => sum + Math.abs(v), 0)
    + radius + error + view.near) + Number.MIN_VALUE;
  const zMin = z - radius - error - pad;
  // A displacement may change near-plane clipping: retain reference geometry.
  if (!(zMin > view.near)) return Infinity;
  const lateral = Math.hypot(...d.map((v, i) => v - view.forward[i] * z));
  const rhoMax = lateral + radius + error + pad;
  // Spectral norm of perspective's Jacobian is focal/z * hypot(1, rho/z).
  // The full displacement segment lies inside the error-inflated source sphere.
  const ratio = error / zMin;
  // Tiny positive errors must never turn into a zero certificate through
  // underflow. Unsupported subnormal arithmetic conservatively retains detail.
  if (!(ratio >= 2 ** -1022)) return Infinity;
  const bound = view.focal * ratio * Math.hypot(1, rhoMax / zMin)
    * (1 + 64 * Number.EPSILON);
  return Number.isFinite(bound) && bound >= 2 ** -1022 ? bound : Infinity;
}

/**
 * Levels require producer-certified symmetric Euclidean position-error bounds
 * relative to level 0, whose source surface lies in bounds. This does NOT
 * certify normals, visibility topology, texture quality or shadow/reflection LOD.
 * Views use square-pixel perspective output sizes, not internal render sizes.
 */
export function createGeometryLodPolicy(levels) {
  if (!Array.isArray(levels) || levels.length < 1 || levels.length > 32) throw RangeError('Geometry LOD: levels');
  for (let i = 0; i < levels.length; i++)
    if (!Object.hasOwn(levels, i)) throw TypeError('Geometry LOD: dense levels required');
  const ids = new Set();
  const owned = levels.map((level, i) => {
    const id = level?.id, errorMeters = finite(level?.errorMeters, 'level.errorMeters');
    const triangleCount = level?.triangleCount;
    if (typeof id !== 'string' || !id.length || id.length > 64 || ids.has(id)
        || errorMeters < 0 || i === 0 && errorMeters !== 0
        || !Number.isSafeInteger(triangleCount) || triangleCount < 1 || triangleCount > 16777216
        || i > 0 && (errorMeters < levels[i - 1].errorMeters || triangleCount > levels[i - 1].triangleCount))
      throw RangeError('Geometry LOD: ordered complete-mesh descriptors');
    ids.add(id);
    return Object.freeze({ id, errorMeters, triangleCount });
  });

  function select({ bounds, views, maxErrorPixels = .5, coarsenMargin = .15, previousId } = {}) {
    const center = vector(bounds?.center, 'bounds.center');
    const radius = finite(bounds?.radius, 'bounds.radius');
    finite(maxErrorPixels, 'maxErrorPixels'); finite(coarsenMargin, 'coarsenMargin');
    if (radius < 0 || maxErrorPixels < 0 || maxErrorPixels > 64 || coarsenMargin < 0 || coarsenMargin >= 1
        || !Array.isArray(views) || views.length < 1 || views.length > 16) throw RangeError('Geometry LOD: selection');
    for (let i = 0; i < views.length; i++)
      if (!Object.hasOwn(views, i)) throw TypeError('Geometry LOD: dense views required');
    const previous = previousId === undefined ? 0 : owned.findIndex(level => level.id === previousId);
    if (previous < 0) throw RangeError('Geometry LOD: previousId');
    const prepared = views.map(prepareView);
    const errors = owned.map(level => Math.max(...prepared.map(view => projectedError(center, radius, level.errorMeters, view))));
    let selected = 0;
    for (let i = 1; i < owned.length; i++) if (errors[i] <= maxErrorPixels) selected = i;
    if (previousId !== undefined && selected > previous) {
      const enter = maxErrorPixels * (1 - coarsenMargin);
      while (selected > previous && errors[selected] > enter) selected--;
    }
    return Object.freeze({ ...owned[selected], index: selected,
      projectedErrorPixels: errors[selected], maxErrorPixels,
      referenceTriangleCount: owned[0].triangleCount, viewCount: prepared.length });
  }

  return Object.freeze({ levels: Object.freeze(owned), select });
}
