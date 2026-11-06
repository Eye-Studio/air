// Numerical QA mapping only. Never authorize GPU/ray rejection from these bounds.
import { createHash } from 'node:crypto';
import { assertOwnedHeightSnapshot } from './captured-height-hierarchies.mjs';
import { composeHeightInterval, intervalAdd as add, intervalSub as sub,
  intervalMul as mul, nextDown, nextUp } from './composed-height-interval.mjs';
import { pointGridBoxSupport } from './point-grid-support.mjs';
import { pointFieldFrameCoordinate } from '../engine/terrain/point-height-field.mjs';
import { rayRadialSupport } from './ray-radial-support.mjs';

const RAD = Math.PI / 180;
const fixed = value => [value, value];
const smooth = x => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };
const wrap360 = x => (x % 360 + 360) % 360;
const freezeRange = value => Object.freeze([...value]);
function padded(lo, hi) {
  const guard = 256 * Number.EPSILON * Math.max(1, Math.abs(lo), Math.abs(hi));
  return [nextDown(lo - guard), nextUp(hi + guard)];
}
function square([lo, hi]) { return padded(lo <= 0 && hi >= 0 ? 0 : Math.min(lo * lo, hi * hi), Math.max(lo * lo, hi * hi)); }
function sqrt(a) { return padded(Math.sqrt(Math.max(0, a[0])), Math.sqrt(Math.max(0, a[1]))); }
function divide(a, b) {
  if (!(b[0] > 0)) throw Error('Positive numerical interval denominator required');
  return mul(a, padded(1 / b[1], 1 / b[0]));
}
function dot(a, b) { return a.reduce((sum, value, i) => add(sum, mul(value, fixed(b[i]))), [0, 0]); }
function atan2Box(y, x) {
  if (x[0] <= 0 && x[1] >= 0 && y[0] <= 0 && y[1] >= 0
    || x[0] < 0 && y[0] <= 0 && y[1] >= 0) return [-Math.PI, Math.PI];
  const values = [Math.atan2(y[0], x[0]), Math.atan2(y[0], x[1]), Math.atan2(y[1], x[0]), Math.atan2(y[1], x[1])];
  return padded(Math.min(...values), Math.max(...values));
}
function boxIntervals(box) {
  const { minimum, maximum } = box || {};
  const a = Array.isArray(minimum) ? [...minimum] : null, b = Array.isArray(maximum) ? [...maximum] : null;
  if (![a, b].every(v => v?.length === 3 && v.every(n => Number.isFinite(n) && Math.abs(n) <= 1e9))
    || a.some((v, i) => v > b[i])) throw Error('Finite ordered render-space box required');
  return a.map((v, i) => [v, b[i]]);
}
function edgeWeight(interval, last, blend) {
  const edge = x => Math.min(x, last - x);
  const lo = Math.min(edge(interval[0]), edge(interval[1]));
  const hi = interval[0] <= last / 2 && interval[1] >= last / 2 ? last / 2 : Math.max(edge(interval[0]), edge(interval[1]));
  return [smooth(lo / blend), smooth(hi / blend)];
}
function wrapInterval(a) {
  if (a[1] - a[0] >= 360 || Math.floor(a[0] / 360) !== Math.floor(a[1] / 360)) return [0, 360];
  return [wrap360(a[0]), wrap360(a[1])];
}
function fineSupport(source, ll) {
  const x = wrapInterval(sub(ll.longitude, fixed(source.west)));
  const y = sub(fixed(source.north), ll.latitude);
  const wx = edgeWeight(x, 10, .5), wy = edgeWeight(y, 10, .5);
  const weight = [wx[0] * wy[0], wx[1] * wy[1]];
  const x0 = Math.max(0, x[0]), x1 = Math.min(10, x[1]), y0 = Math.max(0, y[0]), y1 = Math.min(10, y[1]);
  if (x0 > x1 || y0 > y1 || weight[1] === 0) return { rectangle: null, weight: [0, 0] };
  // Canonical fine sampler uses coordinate*60 + 0.5, not a one-cell origin.
  return { rectangle: { x0: x0 * 60 + .5, x1: x1 * 60 + .5, y0: y0 * 60 + .5, y1: y1 * 60 + .5 }, weight };
}
function sourceBounds(source, support, maxWork) {
  if (!support.rectangle) return { height: [0, 0], range: null };
  const range = source.hierarchy.range({ ...support.rectangle, maxWork });
  if (!range) throw Error('Mapped source rectangle escaped source coverage');
  let height = [...range.sampleF64Bounds];
  if (support.outsidePossible) height = [Math.min(0, height[0]), Math.max(0, height[1])];
  return { height, range };
}

export function createWorldHeightSupport(snapshot, inputFrame) {
  assertOwnedHeightSnapshot(snapshot);
  const { radius, cameraHeight } = inputFrame || {};
  const vector = key => {
    const value = inputFrame?.[key];
    if (!Array.isArray(value) || value.length !== 3 || !value.every(n => Number.isFinite(n) && Math.fround(n) === n)) throw Error('Explicit F32 render/body frame required');
    return Object.freeze([...value]);
  };
  if (!(radius > 12000 && radius <= 1e10 && Math.fround(radius) === radius)
    || !Number.isFinite(cameraHeight) || Math.fround(cameraHeight) !== cameraHeight || Math.abs(cameraHeight) > 1e9
    || radius + cameraHeight <= 0) throw Error('Finite F32 body radius/camera height required');
  if ([snapshot.sources.actor, snapshot.sources.camera].filter(Boolean).some(s => s.frame[3] !== radius)) throw Error('Point source/body radius mismatch');
  const cameraPosition = vector('cameraPosition'), bodyCenter = vector('bodyCenter');
  const offset = cameraPosition.map((v, i) => v - bodyCenter[i]), length = Math.hypot(...offset);
  if (!(length > 0)) throw Error('Noncentral camera/body frame required');
  const up = offset.map(v => v / length);
  const frame = Object.freeze({ radius, cameraHeight, cameraPosition, bodyCenter });
  const frameBytes = Buffer.alloc(32);
  [radius, cameraHeight, ...cameraPosition, ...bodyCenter].forEach((v, i) => frameBytes.writeFloatLE(v, i * 4));
  const frameSha256 = createHash('sha256').update(frameBytes).digest('hex');

  function geographicSupport(p) {
    const v = p.map((a, i) => add(fixed(up[i] * (radius + cameraHeight)), sub(a, fixed(cameraPosition[i]))));
    const horizontal = sqrt(add(square(v[0]), square(v[2])));
    const latitude = atan2Box(v[1], [Math.max(0, horizontal[0]), horizontal[1]]).map(n => n / RAD);
    const longitude = atan2Box(v[0], v[2]).map(n => n / RAD);
    return { latitude: [Math.max(-90, latitude[0]), Math.min(90, latitude[1])],
      longitude: [Math.max(-180, longitude[0]), Math.min(180, longitude[1])] };
  }
  function radialInterval(p) {
    const d = p.map((a, i) => sub(a, fixed(cameraPosition[i]))), vertical = dot(d, up);
    const tangent = d.map((a, i) => sub(a, mul(vertical, fixed(up[i]))));
    const h = add(fixed(cameraHeight), vertical), tt = tangent.reduce((sum, a) => add(sum, square(a)), [0, 0]);
    const numerator = add(mul(h, add(fixed(2 * radius), h)), tt);
    const denominator = add(sqrt(add(square(add(fixed(radius), h)), tt)), fixed(radius));
    return divide(numerator, denominator);
  }
  function queryBox(box, { maxWork = 8192 } = {}, radialOverride = null) {
    if (!Number.isInteger(maxWork) || maxWork < 1 || maxWork > 1_000_000) throw Error('Bounded source query work required');
    const p = boxIntervals(box), ownedBox = { minimum: p.map(a => a[0]), maximum: p.map(a => a[1]) };
    const ll = geographicSupport(p), sources = snapshot.sources, w = sources.coarse.width, h = sources.coarse.height;
    const coarseRect = { x0: (ll.longitude[0] + 180) / 360 * w - .5, x1: (ll.longitude[1] + 180) / 360 * w - .5,
      y0: Math.max(-.5, (90 - ll.latitude[1]) / 180 * h - .5), y1: Math.min(h - .5, (90 - ll.latitude[0]) / 180 * h - .5) };
    const coarse = sourceBounds(sources.coarse, { rectangle: coarseRect }, maxWork);
    let parent = coarse.height;
    const supports = { coarse: Object.freeze(coarseRect) }, ranges = { coarse: coarse.range };
    if (sources.fine) {
      const support = fineSupport(sources.fine, ll), fine = sourceBounds(sources.fine, support, maxWork);
      parent = composeHeightInterval({ version: 3, parent, actor: fine.height, actorWeight: support.weight }).f64;
      supports.fine = Object.freeze({ rectangle: support.rectangle && Object.freeze(support.rectangle), weight: freezeRange(support.weight) });
      ranges.fine = fine.range;
    }
    const actorSupport = pointGridBoxSupport(sources.actor.frame, ownedBox, { moatCells: snapshot.actorMoatCells });
    const actor = sourceBounds(sources.actor, actorSupport, maxWork);
    const composition = { version: snapshot.version, parent, actor: actor.height, actorWeight: actorSupport.weight };
    supports.actor = actorSupport; ranges.actor = actor.range;
    if (snapshot.version === 4) {
      const cameraSupport = pointGridBoxSupport(sources.camera.frame, ownedBox), camera = sourceBounds(sources.camera, cameraSupport, maxWork);
      Object.assign(composition, { camera: camera.height, cameraWeight: cameraSupport.weight, actorMask: actorSupport.moatMask });
      supports.camera = cameraSupport; ranges.camera = camera.range;
    }
    const composed = composeHeightInterval(composition), radial = radialOverride || radialInterval(p), field = sub(radial, composed.f64);
    return Object.freeze({ surfaceHeight: freezeRange(composed.f64), radialAltitude: freezeRange(radial), field: freezeRange(field),
      geography: Object.freeze({ latitude: freezeRange(ll.latitude), longitude: freezeRange(ll.longitude) }),
      supports: Object.freeze(supports), sourceRanges: Object.freeze(ranges), logicalSha256: snapshot.logicalSha256, frameSha256,
      classification: field[0] > 0 ? 'positive-in-numerical-model' : field[1] < 0 ? 'negative-in-numerical-model' : 'unresolved',
      mappingCertificate: false, portableWgslCertificate: false, frameCoherenceCertificate: false, canRejectRay: false, published: false });
  }

  const query = (box, options) => queryBox(box, options);
  function querySegment(ray, options) {
    const input = { origin: Array.from(ray?.origin || []), direction: Array.from(ray?.direction || []),
      minimumT: ray?.minimumT, maximumT: ray?.maximumT };
    const radial = rayRadialSupport(frame, input).interval;
    const p = input.origin.map((n, i) => add(fixed(n), mul(fixed(input.direction[i]), [input.minimumT, input.maximumT])));
    const box = { minimum: p.map(a => a[0]), maximum: p.map(a => a[1]) };
    const result = queryBox(box, options, radial);
    return Object.freeze({ ...result, queryKind: 'ray-segment-numerical-model',
      worldBox: Object.freeze({ minimum: Object.freeze(box.minimum), maximum: Object.freeze(box.maximum) }) });
  }

  function sample(position) {
    boxIntervals({ minimum: position, maximum: position });
    const d = position.map((v, i) => v - cameraPosition[i]);
    const v = d.map((n, i) => n + up[i] * (radius + cameraHeight));
    const latitude = Math.atan2(v[1], Math.hypot(v[0], v[2])) / RAD, longitude = Math.atan2(v[0], v[2]) / RAD;
    const coarse = snapshot.sources.coarse.hierarchy.sample((longitude + 180) / 360 * snapshot.sources.coarse.width - .5,
      (90 - latitude) / 180 * snapshot.sources.coarse.height - .5);
    let parent = coarse;
    if (snapshot.sources.fine) {
      const source = snapshot.sources.fine, x = wrap360(longitude - source.west), y = source.north - latitude;
      const weight = smooth(Math.min(x, 10 - x) / .5) * smooth(Math.min(y, 10 - y) / .5);
      if (weight > 0) parent = parent * (1 - weight) + source.hierarchy.sample(x * 60 + .5, y * 60 + .5) * weight;
    }
    const point = source => {
      const coordinate = pointFieldFrameCoordinate(Float32Array.from(source.frame), position);
      if (!coordinate) return { height: 0, weight: 0, coordinate: null };
      const [x, y] = coordinate, height = source.hierarchy.sample(x, y);
      return { height: height ?? 0, weight: height === null ? 0 : smooth(Math.min(x, source.width - 1 - x) / source.frame[15])
        * smooth(Math.min(y, source.height - 1 - y) / source.frame[15]), coordinate };
    };
    const actor = point(snapshot.sources.actor);
    let height = parent * (1 - actor.weight) + actor.height * actor.weight;
    if (snapshot.version === 4) {
      const camera = point(snapshot.sources.camera), c = actor.coordinate, moat = snapshot.actorMoatCells;
      const outside = c ? c.map((n, i) => Math.min(moat, Math.max(-n, n - ([snapshot.sources.actor.width, snapshot.sources.actor.height][i] - 1), 0))) : [moat, moat];
      const mask = smooth(Math.hypot(...outside) / moat);
      height += (camera.height - parent) * camera.weight * mask;
    }
    const vertical = d.reduce((sum, n, i) => sum + n * up[i], 0), hh = cameraHeight + vertical;
    const tt = d.reduce((sum, n, i) => sum + (n - up[i] * vertical) ** 2, 0);
    const radial = (hh * (2 * radius + hh) + tt) / (Math.sqrt((radius + hh) ** 2 + tt) + radius);
    return Object.freeze({ height, radialAltitude: radial, field: radial - height, latitude, longitude });
  }
  return Object.freeze({ frame, frameSha256, logicalSha256: snapshot.logicalSha256, query, querySegment, sample,
    mappingCertificate: false, portableWgslCertificate: false, canRejectRay: false });
}
