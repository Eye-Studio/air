import { cubePoint, CUBE_FACES } from '../geometry/cube-sphere.mjs';
import { createPlanetMeshCoverPlan } from './planet-mesh-cover-plan.mjs';

const finite = n => typeof n === 'number' && Number.isFinite(n);
const key = c => `${c.face}/${c.level}/${c.x}/${c.y}`;
const norm = v => Math.hypot(...v);
function own(object, name) {
  const d = object && Object.getOwnPropertyDescriptor(object, name);
  if (!d || !Object.hasOwn(d, 'value')) throw TypeError('Screen-error data property: ' + name);
  return d.value;
}
function viewInput(input) {
  const position = own(input, 'position');
  const eye = ['x', 'y', 'z'].map(k => own(position, k));
  const forward = ['x', 'y', 'z'].map(k => own(own(input, 'forward'), k));
  const width = own(input, 'width'), height = own(input, 'height'), fov = own(input, 'verticalFovDegrees');
  if (!eye.every(finite) || !finite(norm(eye)) || !forward.every(finite) || !finite(norm(forward)) || !(norm(forward) > 1e-12)
    || ![width, height].every(n => Number.isInteger(n) && n > 0 && n <= 32768)
    || !finite(fov) || fov <= 0 || fov >= 170) throw RangeError('Screen-error view domain');
  const tangent = Math.tan(fov * Math.PI / 360);
  const length = norm(forward);
  return { eye, forward: forward.map(n => n / length), focal: height / (2 * tangent), cornerAngle: Math.atan(tangent * Math.hypot(1, width / height)) };
}

export function snapshotPlanetScreenViews(views) {
  if (!Array.isArray(views) || !views.length || views.length > 8) throw RangeError('Screen-error view count');
  return Object.freeze(Array.from({ length: views.length }, (_, i) => {
    const v = own(views, String(i));
    const copy = { position: Object.freeze(Object.fromEntries(['x', 'y', 'z'].map(k => [k, own(own(v, 'position'), k)]))),
      forward: Object.freeze(Object.fromEntries(['x', 'y', 'z'].map(k => [k, own(own(v, 'forward'), k)]))),
      width: own(v, 'width'), height: own(v, 'height'), verticalFovDegrees: own(v, 'verticalFovDegrees') };
    viewInput(copy); return Object.freeze(copy);
  }));
}

/** Conservative radial/Hausdorff positional bound, not a grazing-ray t or
 * normal/shadow certificate. Height bounds must enclose the ENTIRE source cell.
 * The screen bound applies to points projecting into each supplied viewport.
 */
export function boundPlanetMeshCellScreenError({ cell, radius, cells = 16, minimumHeight, maximumHeight, views, innerOpaqueRadius = null, sampleHeightVariationMeters = null, samplePositionErrorMeters = null } = {}) {
  const face = own(cell, 'face'), level = own(cell, 'level'), x = own(cell, 'x'), y = own(cell, 'y');
  if (!CUBE_FACES.includes(face) || !Number.isInteger(level) || level < 0 || level > 30
    || ![x, y].every(n => Number.isInteger(n) && n >= 0 && n < 2 ** level)) throw RangeError('Screen-error cell');
  if (!finite(radius) || radius <= 0 || !finite(minimumHeight) || !finite(maximumHeight)
    || minimumHeight > maximumHeight || radius + minimumHeight <= 0
    || !Number.isInteger(cells) || cells < 2 || cells > 128 || (cells & (cells - 1))) throw RangeError('Screen-error radial/grid domain');
  if (!Array.isArray(views) || !views.length || views.length > 8) throw RangeError('Screen-error view count');
  const width = 2 / 2 ** level, lo = radius + minimumHeight, hi = radius + maximumHeight;
  if (!finite(lo) || !finite(hi)) throw RangeError('Screen-error radial overflow');
  if (innerOpaqueRadius !== null && (!finite(innerOpaqueRadius) || innerOpaqueRadius <= 0 || innerOpaqueRadius > lo))
    throw RangeError('Screen-error inscribed opaque radius');
  const variation = maximumHeight - minimumHeight;
  if (sampleHeightVariationMeters !== null && (!finite(sampleHeightVariationMeters) || sampleHeightVariationMeters < 0 || sampleHeightVariationMeters > variation))
    throw RangeError('Screen-error sample height variation');
  if(samplePositionErrorMeters!==null&&(!finite(samplePositionErrorMeters)||samplePositionErrorMeters<0))
    throw RangeError('Screen-error sample position error');
  const u0 = 2 * x / 2 ** level - 1, v0 = 2 * y / 2 ** level - 1;
  const axisMinimum = a => a <= 0 && a + width >= 0 ? 0 : Math.min(Math.abs(a), Math.abs(a + width));
  const minimumCubeNorm = Math.hypot(1, axisMinimum(u0), axisMinimum(v0));
  // Every segment in this convex cube rectangle has |q|>=minimumCubeNorm;
  // the differential norm of normalize(q) is therefore <=1/minimumCubeNorm.
  const cellAngle = Math.min(Math.PI, Math.SQRT2 * width / (2 * minimumCubeNorm));
  const triangleAngle = Math.SQRT2 * width / (cells * minimumCubeNorm);
  // 2*sin(theta/2)^2 avoids cancellation for deeply refined cells.
  const curvature = hi * 2 * Math.sin(triangleAngle / 2) ** 2;
  const localExtent = 2 * hi * Math.sin(cellAngle / 2) + variation;
  const packing = Math.sqrt(3) * localExtent * 2 ** -24 + 1024 * Number.EPSILON * Math.max(1, hi);
  const positionErrorMeters = Math.min((sampleHeightVariationMeters ?? variation) + curvature,
    samplePositionErrorMeters??Infinity) + packing;
  const raw = cubePoint(face, 2 * (x + .5) / 2 ** level - 1, 2 * (y + .5) / 2 ** level - 1);
  const length = norm(raw), center = raw.map(n => n / length * ((lo + hi) / 2));
  const ballRadius = 2 * hi * Math.sin(cellAngle / 2) + variation / 2 + positionErrorMeters;
  if (![positionErrorMeters, ballRadius, ...center].every(finite)) throw RangeError('Screen-error bound overflow');
  const perView = Array.from(views, input => {
    const v = viewInput(input), radial = norm(v.eye);
    const delta = center.map((n, i) => n - v.eye[i]), centerDistance = norm(delta);
    if (innerOpaqueRadius !== null && radial > innerOpaqueRadius && centerDistance > ballRadius) {
      const targetAngle = Math.acos(Math.max(-1, Math.min(1,
        delta.reduce((sum, n, i) => sum - n / centerDistance * v.eye[i] / radial, 0))));
      const targetRadius = Math.asin(ballRadius / centerDistance);
      const opaqueAngle = Math.asin(innerOpaqueRadius / radial);
      // Every point in the ball is inside the body's silhouette AND beyond
      // its tangent distance. Thus every camera-to-ball segment enters the
      // inscribed opaque sphere first. Strict margins retain horizon cells.
      const tangentDistance = Math.sqrt((radial - innerOpaqueRadius) * (radial + innerOpaqueRadius));
      if (targetAngle + targetRadius + 1e-10 < opaqueAngle
        && centerDistance - ballRadius > tangentDistance + 1e-6 * Math.max(1, radial))
        return Object.freeze({ distanceLowerMeters: centerDistance - ballRadius, pixels: 0, occludedByBody: true });
    }
    if (centerDistance > ballRadius) {
      const angularRadius = Math.asin(ballRadius / centerDistance);
      const separation = Math.acos(Math.max(-1, Math.min(1, delta.reduce((sum, n, i) => sum + n / centerDistance * v.forward[i], 0))));
      if (separation - angularRadius > v.cornerAngle + 1e-10)
        return Object.freeze({ distanceLowerMeters: Math.max(0, centerDistance - ballRadius), pixels: 0, outsideViewCone: true });
    }
    const distanceLowerMeters = Math.max(0, radial - hi - positionErrorMeters, lo - positionErrorMeters - radial,
      norm(v.eye.map((n, i) => n - center[i])) - ballRadius);
    let pixels = Infinity;
    if (distanceLowerMeters > positionErrorMeters) {
      const angle = Math.asin(positionErrorMeters / distanceLowerMeters), outer = v.cornerAngle + angle;
      if (outer < Math.PI / 2) pixels = v.focal * angle / Math.cos(outer) ** 2;
    }
    return Object.freeze({ distanceLowerMeters, pixels });
  });
  return Object.freeze({ positionErrorMeters, curvatureErrorMeters: curvature, heightVariationMeters: variation,
    packingReserveMeters: packing, pixels: Math.max(...perView.map(v => v.pixels)), perView: Object.freeze(perView),
    scope: 'Projected positional error only; not ray t, normals, shadows or GPU arithmetic certification' });
}

/** Preparation-only LOD. Budget failure returns no partial/admitted cover.
 * Source query is an immutable generation's conservative height enclosure.
 */
export function createPlanetScreenErrorPlan({ source, views, pixelError = .75, cells = 16, maxLeaves = 512, maxLevel = 30 } = {}) {
  const generation = own(source, 'generation'), radius = own(source, 'radius'), query = own(source, 'query');
  const opaqueDescriptor = Object.getOwnPropertyDescriptor(source, 'innerOpaqueRadius');
  if (opaqueDescriptor && !Object.hasOwn(opaqueDescriptor, 'value')) throw TypeError('Screen-error opaque radius data property');
  const innerOpaqueRadius = opaqueDescriptor ? opaqueDescriptor.value : null;
  const positionDescriptor=Object.getOwnPropertyDescriptor(source,'queryGridPositionError');
  if(positionDescriptor&&(!Object.hasOwn(positionDescriptor,'value')||typeof positionDescriptor.value!=='function'))
    throw TypeError('Screen-error grid position data function');
  const gridDescriptor = positionDescriptor??Object.getOwnPropertyDescriptor(source, 'queryGridVariation');
  if (gridDescriptor && (!Object.hasOwn(gridDescriptor, 'value') || typeof gridDescriptor.value !== 'function')) throw TypeError('Screen-error grid query data function');
  if (typeof query !== 'function' || !finite(pixelError) || pixelError <= 0 || pixelError > 32) throw TypeError('Screen-error source/pixel budget');
  const frozenViews = snapshotPlanetScreenViews(views);
  const refine = [], cache = new Map();
  for (;;) {
    const plan = createPlanetMeshCoverPlan({ generation, refine, maxLeaves, maxLevel });
    const assessments = plan.cells.map(cell => {
      const id = key(cell);
      if (!cache.has(id)) {
        const bounds = query.call(source, Object.freeze({ face: cell.face, level: cell.level, x: cell.x, y: cell.y }));
        if (own(bounds, 'generation') !== generation) throw Error('Screen-error source generation changed');
        const options = { cell, radius, cells, minimumHeight: own(bounds, 'minimum'),
          maximumHeight: own(bounds, 'maximum'), views: frozenViews, innerOpaqueRadius };
        let assessment = boundPlanetMeshCellScreenError(options);
        if (assessment.pixels > pixelError && gridDescriptor && cell.level + Math.log2(cells) <= 30) {
          const micro = gridDescriptor.value.call(source, Object.freeze({ face: cell.face, level: cell.level, x: cell.x, y: cell.y }), cells);
          if (own(micro, 'generation') !== generation) throw Error('Screen-error grid source generation changed');
          const requestedVariation = own(micro, 'maximumVariation');
          if (!finite(requestedVariation) || requestedVariation < 0) throw RangeError('Screen-error grid variation');
          const variation = Math.min(requestedVariation, options.maximumHeight - options.minimumHeight);
          const position=positionDescriptor?own(micro,'maximumPositionError'):null;
          assessment = boundPlanetMeshCellScreenError({ ...options, sampleHeightVariationMeters: variation,samplePositionErrorMeters:position });
        }
        cache.set(id, assessment);
      }
      return cache.get(id);
    });
    const unresolved = plan.cells.filter((_, i) => assessments[i].pixels > pixelError);
    if (!unresolved.length) return Object.freeze({ generation, radius, cells, views: frozenViews, plan, assessments: Object.freeze(assessments),
      pixelError, maximumPixelError: Math.max(...assessments.map(a => a.pixels)),
      sourceQueries: cache.size, gpuAdmitted: false, visibilityCertified: false, normalsCertified: false });
    for (const cell of unresolved) {
      if (cell.level >= maxLevel) throw RangeError('Screen-error maxLevel budget exhausted; retain canonical rendering');
      // One child address requests splitting its parent into all four children.
      refine.push({ face: cell.face, level: cell.level + 1, x: cell.x * 2, y: cell.y * 2 });
    }
  }
}
