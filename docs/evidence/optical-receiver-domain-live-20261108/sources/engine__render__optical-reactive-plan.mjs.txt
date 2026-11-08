import { isOutsideLightReceiverHeightHull } from './optical-shadow-height-hull.mjs';
import { isOutsideLightReceiverDomainHull } from './optical-shadow-domain.mjs';

const MAX_RADIUS = 384;
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const sub = (a, b) => a.map((v, i) => v - b[i]);
function vector(v, name) {
  if (!Array.isArray(v) || v.length !== 3 || ![0, 1, 2].every(i => Object.hasOwn(v, i) && Number.isFinite(v[i]) && Math.abs(v[i]) <= 1e9))
    throw TypeError(`Invalid ${name} vector`);
  return v.slice();
}
function list(v, max, name) {
  if (!Array.isArray(v) || v.length > max || !Array.from({ length: v.length }, (_, i) => Object.hasOwn(v, i)).every(Boolean))
    throw TypeError(`Invalid dense ${name}`);
  return v;
}
function box(v) {
  const min = vector(v?.min, 'minimum'), max = vector(v?.max, 'maximum');
  if (min.some((x, i) => x > max[i])) throw RangeError('Unordered AABB');
  return { min, max };
}
const vertices = b => Array.from({ length: 8 }, (_, k) => b.min.map((v, i) => k & (1 << i) ? b.max[i] : v));
// A clipped box has its surviving corners plus intersections of its 12 edges.
function clipBox(b, height) {
  const v = vertices(b), d = v.map(height), out = v.filter((_, i) => d[i] >= 0);
  for (let k = 0; k < 8; k++) for (let axis = 0; axis < 3; axis++) {
    const j = k ^ (1 << axis); if (j <= k || (d[k] < 0) === (d[j] < 0)) continue;
    const t = d[k] / (d[k] - d[j]);
    out.push(v[k].map((x, i) => x + t * (v[j][i] - x)));
  }
  return out;
}

/** F64 planning of current-image physical aperture/shadow support, not shadow
 * geometry or a WGSL rounding certificate. Completeness, bounds and clearance
 * are caller contracts. Packet bytes are fresh mutable upload snapshots. */
export function planOpticalReactiveSupport({ camera, previousCamera, sceneClearanceLowerBound: clearance,
  dynamicBounds, lights, receiverPlanes, planesComplete, historyAvailable, features, maxDilationRadius = MAX_RADIUS } = {}) {
  if (!Number.isInteger(maxDilationRadius) || maxDilationRadius < 0 || maxDilationRadius > 16383)
    throw RangeError('Optical maximum dilation radius must be 0..16383');
  if (!camera || camera.ySign !== -1) throw TypeError('Canonical camera ySign -1 required');
  const position = vector(camera.position, 'position'), forward = vector(camera.forward, 'forward');
  const right = vector(camera.right, 'right'), up = vector(camera.up, 'up');
  const { width: W, height: H, fov, apertureDiameter: aperture, focusDistance: F } = camera;
  if (![W, H].every(n => Number.isInteger(n) && n >= 1 && n <= 16384) || W * H > 4 * 1024 ** 2
    || !Number.isFinite(fov) || fov <= 0 || fov >= 179
    || !Number.isFinite(aperture) || aperture < 0 || aperture > 1e9
    || !Number.isFinite(F) || F <= 0 || F > 1e9) throw RangeError('Invalid optical camera');
  const axes = [forward, right, up];
  if (axes.some(a => Math.abs(dot(a, a) - 1) > 1e-6)
    || [[0, 1], [0, 2], [1, 2]].some(([a, b]) => Math.abs(dot(axes[a], axes[b])) > 1e-6))
    throw RangeError('Orthonormal camera required');
  // Unknown previous pose conservatively invalidates view-dependent specular
  // receivers. Screen motion alone can be zero at an orbit-camera target.
  if (previousCamera != null && (typeof previousCamera !== 'object' || Array.isArray(previousCamera))) throw TypeError('Invalid previous camera');
  const beforePose = previousCamera == null ? null : ['position', 'forward', 'right', 'up'].map(key => vector(previousCamera[key], 'previous camera'));
  const viewChanged = !beforePose || [position, forward, right, up].some((now, a) => now.some((v, i) => v !== beforePose[a][i]));
  const featureKeys = ['reflections', 'indirect', 'transmission', 'participatingMedia'];
  if (typeof planesComplete !== 'boolean' || typeof historyAvailable !== 'boolean' || !features || typeof features !== 'object' || Array.isArray(features)
    || Reflect.ownKeys(features).length !== 4 || !featureKeys.every(k => Object.hasOwn(features, k) && typeof features[k] === 'boolean'))
    throw TypeError('Explicit transport completeness/features required');
  const casters = list(dynamicBounds, 32, 'casters').map(v => ({ current: box(v?.current), previous: box(v?.previous) }));
  const emitters = list(lights, 16, 'lights').map(box);
  const planes = list(receiverPlanes, 32, 'planes').map(p => {
    const normal = vector(p?.normal, 'plane normal');
    if (Math.abs(dot(normal, normal) - 1) > 1e-6 || !Number.isFinite(p.constant) || Math.abs(p.constant) > 1e9)
      throw RangeError('Unit finite receiver plane required');
    return { normal, constant: p.constant, bounds: p.bounds === undefined ? null : box(p.bounds) };
  });
  // Dynamic geometry also invalidates nonplanar receiver classes; finite-plane
  // rectangles cover only the caller-declared planar receiving surfaces.
  const reasons = [], rects = []; let flags = (casters.length ? 2 | 8 : 0) | (historyAvailable ? 16 : 0);
  if (features.reflections && (casters.length || viewChanged)) flags |= 4;
  const r = aperture / 2, tan = Math.tan(fov * Math.PI / 360), focal = H / tan;
  const cosMin = 1 / Math.sqrt(1 + tan * tan * ((W / (2 * H)) ** 2 + .25));
  let minForward = 0, radius = Infinity;
  if (Number.isFinite(clearance) && clearance > r && F > r) {
    minForward = (clearance - r) * F * cosMin / (F + r);
    radius = Math.ceil(r * focal * (1 / minForward + (F + r) / (F * cosMin * (F - r)))) + 2;
  }
  const radii = [Math.min(W - 1, radius), Math.min(H - 1, radius)];
  const full = reason => { flags |= 1; if (!reasons.includes(reason)) reasons.push(reason); };
  if (!historyAvailable) full('missing-submitted-guides');
  if (viewChanged && (features.transmission || features.participatingMedia)) full('unsupported-view-transport');
  if (!Number.isFinite(radius) || minForward <= 0) full('unsupported-clearance-or-focus');
  if (radii.some(n => n > maxDilationRadius)) full('dilation-capacity');
  if (casters.length) {
    if (!planesComplete) { flags |= 8; full('incomplete-receiver-planes'); }
    if (features.indirect || features.transmission || features.participatingMedia) full('unsupported-dynamic-transport');
    if (2 * casters.length * emitters.length * planes.length > 2048) full('shadow-work-budget');
  }
  function project(points) {
    if (!points.length) return;
    const xy = points.map(p => {
      const q = sub(p, position), z = dot(q, forward);
      return [W / 2 + focal * dot(q, right) / z, H / 2 - focal * dot(q, up) / z];
    });
    if (xy.some(p => !p.every(Number.isFinite))) { full('nonfinite-projection'); return; }
    const lo = [0, 1].map(i => Math.floor(Math.min(...xy.map(p => p[i])) - radii[i]));
    const hi = [0, 1].map(i => Math.ceil(Math.max(...xy.map(p => p[i])) + radii[i]) + 1);
    const a = [Math.max(0, lo[0]), Math.max(0, lo[1]), Math.min(W, hi[0]), Math.min(H, hi[1])];
    if (a[0] < a[2] && a[1] < a[3]) {
      if (rects.length === 512) full('rectangle-budget'); else rects.push(a);
    }
  }
  function projectBox(b) { project(clipBox(b, p => dot(sub(p, position), forward) - minForward)); }
  const projectedReceivers = new Set();
  function unresolvedReceiver(plane, reason) {
    if (!plane.bounds) { full(reason); return; }
    if (projectedReceivers.has(plane)) return;
    projectedReceivers.add(plane);
    projectBox(plane.bounds);
  }
  if (!(flags & 1)) for (const caster of casters) for (const b of [caster.current, caster.previous]) {
    projectBox(b);
    for (const plane of planes) for (const light of emitters) {
      if (plane.bounds && isOutsideLightReceiverDomainHull(b, light, plane.bounds)) continue;
      if (isOutsideLightReceiverHeightHull(b, light, plane)) continue;
      const height = p => dot(p, plane.normal) + plane.constant;
      const lv = vertices(light), lh = lv.map(height);
      const sign = Math.min(...lh) > 0 ? 1 : Math.max(...lh) < 0 ? -1 : 0;
      if (!sign) { unresolvedReceiver(plane, 'light-crosses-receiver'); continue; }
      const ph = vertices(b).map(p => sign * height(p)), lowL = Math.min(...lh.map(v => sign * v));
      if (Math.max(...ph) < 0 || Math.min(...ph) > Math.max(...lh.map(v => sign * v))) continue;
      if (Math.max(...ph) >= lowL) { unresolvedReceiver(plane, 'occluder-light-height-overlap'); continue; }
      const pv = clipBox(b, p => sign * height(p)), shadow = [];
      for (const p of pv) for (const l of lv) {
        const hl = sign * height(l), hp = sign * height(p), t = hl / (hl - hp);
        shadow.push(l.map((v, i) => v + t * (p[i] - v)));
      }
      if (shadow.some(p => !p.every(Number.isFinite))) { unresolvedReceiver(plane, 'nonfinite-shadow'); continue; }
      if (shadow.length) {
        if (plane.bounds) {
          const clipped = { min: [0, 1, 2].map(c => Math.max(plane.bounds.min[c], Math.min(...shadow.map(p => p[c])))),
            max: [0, 1, 2].map(c => Math.min(plane.bounds.max[c], Math.max(...shadow.map(p => p[c])))) };
          if (clipped.min.every((v, c) => v <= clipped.max[c])) projectBox(clipped);
          continue;
        }
        // With positive denominators, every product-interior shadow point is
        // a positive weighted combination of these product-vertex projections.
        // Avoid introducing impossible AABB corners when all points are in
        // front. Near-plane clipping retains the bounded box fallback.
        if (shadow.every(p => dot(sub(p, position), forward) >= minForward)) project(shadow);
        else projectBox({ min: [0, 1, 2].map(i => Math.min(...shadow.map(p => p[i]))),
          max: [0, 1, 2].map(i => Math.max(...shadow.map(p => p[i]))) });
      }
    }
  }
  const global = !!(flags & 1), finalRects = global ? [[0, 0, W, H]] : rects;
  const rx = global ? 0 : Math.min(maxDilationRadius, radii[0]);
  const ry = global ? 0 : Math.min(maxDilationRadius, radii[1]);
  const tileWidth = Math.ceil(W / 8), tileHeight = Math.ceil(H / 8);
  const tileBytes = new Uint32Array(tileWidth * tileHeight);
  if (!global) {
    const stride = tileWidth + 1, diff = new Int32Array(stride * (tileHeight + 1));
    for (const [x0, y0, x1, y1] of finalRects) {
      const a = Math.floor(x0 / 8), b = Math.floor(y0 / 8), c = Math.ceil(x1 / 8), d = Math.ceil(y1 / 8);
      diff[b * stride + a]++; diff[b * stride + c]--;
      diff[d * stride + a]--; diff[d * stride + c]++;
    }
    for (let y = 0; y < tileHeight; y++) for (let x = 0; x < tileWidth; x++) {
      const i = y * stride + x;
      diff[i] += (x ? diff[i - 1] : 0) + (y ? diff[i - stride] : 0) - (x && y ? diff[i - stride - 1] : 0);
      tileBytes[y * tileWidth + x] = diff[i] > 0 ? 1 : 0;
    }
  }
  return Object.freeze({ global, flags, radii: Object.freeze([rx, ry]), reasons: Object.freeze(reasons),
    rects: Object.freeze(finalRects.map(a => Object.freeze(a.slice()))),
    rectCount: finalRects.length, tileSize: Object.freeze([tileWidth, tileHeight]), tileBytes,
    frameBytes: new Uint8Array(new Uint32Array([0, 0, W, H, rx, ry, flags, tileBytes.length]).buffer),
    rectBytes: new Uint8Array(new Uint32Array(finalRects.flat()).buffer),
    callerContractsRequired: true, canRejectRay: false, portableWgslCertificate: false, performanceAccepted: false });
}
