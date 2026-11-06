import { decodeGlobalRelief, encodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { encodeReliefTile, TILE_SIZE } from '../engine/terrain/relief-tile.mjs';
import { createFineRelief } from '../engine/terrain/fine-relief.mjs';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';
import { createPointRelief, composePointReliefCamera } from '../engine/terrain/point-relief.mjs';
import { appendPointFineTraceDomain } from '../engine/terrain/point-fine-trace-domain.mjs';

// Controlled synthetic smooth fields, NOT captured assets or a general terrain oracle.
const R = 6371000, H = 200000, RAD = Math.PI / 180;
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const at = (o, d, t) => o.map((v, i) => v + t * d[i]);
const unit = (lat, lon) => [Math.cos(lat * RAD) * Math.sin(lon * RAD),
  Math.sin(lat * RAD), Math.cos(lat * RAD) * Math.cos(lon * RAD)];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const f32 = a => Object.freeze(a.map(Math.fround));

function fields(pointLatitude) {
  const base = decodeGlobalRelief(encodeGlobalRelief(4, 2, new Float32Array(8).fill(100)));
  const tiles = [0, 1, 2, 3].map(i => {
    const x = 35 + i % 2, y = 17 + Math.floor(i / 2);
    const values = Float32Array.from({ length: TILE_SIZE ** 2 }, (_, n) => {
      const lon = (x * 300 + n % TILE_SIZE - .5) / 60 - 180;
      const lat = 90 - (y * 300 + Math.floor(n / TILE_SIZE) - .5) / 60;
      return 500 + 25 * Math.sin(lon * .4) + 20 * Math.sin(lat * .3);
    });
    return encodeReliefTile({ x, y, values, northPole: 100, southPole: 100 });
  });
  const fine = createFineRelief(base, tiles, { x: 35, y: 17, radius: R });
  const n = 13, half = (n - 1) * .001 / 2;
  const samples = Float32Array.from({ length: n * n }, (_, i) =>
    900 + 3 * Math.sin((i % n - 6) * .1) + 2 * Math.sin((Math.floor(i / n) - 6) * .1));
  const field = createPointHeightField(new Uint8Array(samples.buffer), {
    width: n, height: n, origin: [-half, pointLatitude + half], step: [.001, -.001],
    grid: 'PixelIsPoint', dataType: 'float32-le', horizontalCrs: 4326,
    verticalCrs: 3855, units: 'metres',
  }, { blendCells: 2 });
  return { fine, relief: createPointRelief(fine, field, { radius: R }),
    rectangles: [[-5, 5, -5, 5], [pointLatitude - half, pointLatitude + half, -half, half]] };
}

// Exact direction-dot maximization on these non-wrapping angular rectangles,
// followed by clamped radial minimization. Independent of GPU sphere/plane bounds.
function supportDistance(p, rectangles, minimum, maximum) {
  return Math.min(...rectangles.map(([south, north, west, east]) => {
    const longitude = clamp(Math.atan2(p[0], p[2]), west * RAD, east * RAD);
    const candidates = [west * RAD, east * RAD, longitude];
    let best = -Infinity, direction;
    for (const lon of candidates) {
      const horizontal = p[0] * Math.sin(lon) + p[2] * Math.cos(lon);
      const latitude = clamp(Math.atan2(p[1], horizontal), south * RAD, north * RAD);
      for (const lat of [south * RAD, north * RAD, latitude]) {
        const u = [Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon)];
        const projection = dot(p, u);
        if (projection > best) { best = projection; direction = u; }
      }
    }
    const radius = clamp(best, R + minimum, R + maximum);
    return Math.hypot(...p.map((v, i) => v - radius * direction[i]));
  }));
}

function sphereInterval(origin, direction, radius) {
  const a = dot(direction, direction), b = dot(origin, direction);
  const discriminant = b * b - a * (dot(origin, origin) - radius * radius);
  if (discriminant < 0) return null;
  const root = Math.sqrt(discriminant);
  return [(-b - root) / a, (-b + root) / a];
}

function firstRoot(origin, direction, maxT, relief, packet) {
  const field = t => {
    const p = at(origin, direction, t), radius = Math.hypot(...p);
    return radius - R - relief.sampleHeight(Math.asin(p[1] / radius) / RAD,
      Math.atan2(p[0], p[2]) / RAD);
  };
  if (!maxT) {
    if (Math.abs(field(0)) <= 2) throw Error('Sample-only query near a root');
    return null;
  }
  if (!(Math.hypot(...origin) > R + packet[5])) throw Error('Root origin below highest height');
  const outer = sphereInterval(origin, direction, R + packet[5]);
  if (!outer) return null;
  let intervals = [[Math.max(0, outer[0]), Math.min(maxT, outer[1])]];
  const inner = sphereInterval(origin, direction, R + packet[4]);
  if (inner) intervals = intervals.flatMap(([a, b]) => [[a, Math.min(b, inner[0])], [Math.max(a, inner[1]), b]]);
  let probes = 0;
  const evaluate = t => {
    if (++probes > 250000) throw Error('Smooth-fixture oracle probe budget exceeded');
    return field(t);
  };
  for (const [start, end] of intervals) {
    if (end < start) continue;
    let a = start, fa = evaluate(a);
    if (Math.abs(fa) < 1e-7) return a;
    // At most 2 m in ray parameter, using quantized directions WITHOUT renormalizing.
    const steps = Math.max(1, Math.ceil((end - start) / 2));
    for (let i = 1; i <= steps; i++) {
      let b = start + (end - start) * i / steps, fb = evaluate(b);
      if (fa * fb <= 0) {
        while (b - a > .001) {
          const m = (a + b) / 2, fm = evaluate(m);
          if (fa * fm <= 0) { b = m; fb = fm; } else { a = m; fa = fm; }
        }
        return (a + b) / 2;
      }
      a = b; fa = fb;
    }
  }
  return null;
}

function queries(relief, packet, rectangles, latitude) {
  const radial = (lat, lon, maxT = 400000, eligible = null, altitude = H) => {
    const u = unit(lat, lon);
    return [u.map(v => v * (R + altitude)), u.map(v => -v), maxT, eligible];
  };
  const grazing = impact => {
    const u = unit(20, 30), tangent = [Math.cos(30 * RAD), 0, -Math.sin(30 * RAD)];
    const inward = Math.sqrt(1 - (impact / (R + H)) ** 2), sideways = impact / (R + H);
    return [u.map(v => v * (R + H)), u.map((v, i) => -inward * v + sideways * tangent[i]), 2000000, null];
  };
  // Order is stable: coarse, fine, point, horizon miss, grazing hit, support probes.
  return [radial(25, 30, 400000, 1), radial(2, 2, 400000, 0), radial(latitude, 0, 4000, 0, 2000),
    grazing(R + 1500), grazing((R + 100) * Math.sqrt(1 - .05 ** 2)),
    radial(0, 5.001, 0), radial(latitude, .0061, 0, null, 1000),
    radial(0, 1, 0, 0)].map(([o, d, t, expectedEligible], index) => {
    const origin = f32(o), direction = f32(d), maxT = Math.fround(t);
    const expectedRoot = firstRoot(origin, direction, maxT, relief, packet);
    let rootTolerance = 2;
    if (index === 4) {
      const p = at(origin, direction, expectedRoot);
      const incidence = Math.abs(dot(p, direction)) / Math.hypot(...p);
      // Pre-GPU budget: shader field stopping tolerance plus 1 m F32 field
      // allowance, divided by radial rate, plus 2 m parameter/scan margin.
      const stop = Math.max(.05, expectedRoot * 1e-6);
      rootTolerance = Math.ceil((stop + 1) / incidence + 2);
      if (expectedRoot === null || incidence < .049 || incidence > .051
          || rootTolerance > 100) throw Error('Modest grazing fixture/tolerance drift');
    }
    return Object.freeze({ origin, direction, maxT,
      expectedRoot, rootTolerance,
      minimumDomainDistance: supportDistance(origin, rectangles, packet[4], packet[5]),
      expectedEligible });
  });
}

export function buildPointFineDomainFixture() {
  const cases = [], sources = [];
  for (const [name, latitude] of [['A', 0], ['B', 7]]) {
    const source = fields(latitude), { fine, relief, rectangles } = source;
    sources.push(source);
    const legacy = relief.gpuPacket(R);
    const extended = appendPointFineTraceDomain(legacy, fine, { radius: R });
    const rays = queries(relief, legacy, rectangles, latitude), id = `${name}-legacy`;
    const add = (suffix, packet, eligible, equivalentTo) => cases.push(Object.freeze({
      id: `${name}-${suffix}`, packet, equivalentTo,
      rays: Object.freeze(rays.map(ray => Object.freeze({ ...ray,
        expectedEligible: eligible === null ? ray.expectedEligible : eligible }))),
    }));
    add('legacy', legacy, 0, null);
    add('valid', extended, null, null);
    const d = legacy[15], tail = legacy.length;
    for (const [suffix, offset, value] of [
      ['stale-tail', d + 37, 0], ['wrong-pointer', d + 37, tail + 1],
      ['bad-tag', tail, 0], ['nan-parent-bound', tail + 2, NaN],
      ['inf-center', tail + 4, Infinity], ['nan-plane', tail + 8, NaN],
    ]) {
      const packet = extended.slice(); packet[offset] = value;
      add(suffix, packet, 0, id);
    }
  }
  const [actor, camera] = sources;
  const cameraLayer = createPointRelief(actor.fine, camera.relief.pointField, { radius: R });
  const composed = composePointReliefCamera(actor.relief, cameraLayer, { radius: R });
  const packet = composed.gpuPacket(R);
  const rectangles = [...actor.rectangles, camera.rectangles[1]];
  cases.push(Object.freeze({ id: 'v4-camera-fallback', packet, equivalentTo: null,
    rays: Object.freeze(queries(composed, packet, rectangles, 7).map(ray =>
      Object.freeze({ ...ray, expectedEligible: 0 }))),
  }));
  return Object.freeze({ radius: R, cameraHeight: H, cases: Object.freeze(cases) });
}
