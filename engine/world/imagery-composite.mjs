/** Pure geographic parent+detail imagery composite (linear-light, straight alpha). */

const MAX_EDGE = 1024;
const MAX_LAYERS = 4;
const COVERAGE_EPS = 1e-5;

const DECODE = Float64Array.from({ length: 256 }, (_, value) => {
  const s = value / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
});
const ENCODE = Uint8Array.from({ length: 65536 }, (_, value) => {
  const s = value / 65535;
  return Math.round(255 * (s <= 0.0031308 ? 12.92 * s : 1.055 * s ** (1 / 2.4) - 0.055));
});

function finiteNumber(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${label} must be a finite number`);
  }
}

function positiveInt(value, label, max) {
  if (!Number.isInteger(value) || value < 1 || value > max) {
    throw new RangeError(`${label} must be an integer in [1, ${max}]`);
  }
}

function unwrapLon(lon, center) {
  let x = lon - center;
  x = ((x + 180) % 360 + 360) % 360 - 180;
  return center + x;
}

function validateBounds(bounds, label) {
  if (!bounds || typeof bounds !== 'object') throw new TypeError(`${label} bounds`);
  const { latMin, latMax, lonMin, lonMax } = bounds;
  for (const [name, value] of [['latMin', latMin], ['latMax', latMax],
    ['lonMin', lonMin], ['lonMax', lonMax]]) {
    finiteNumber(value, `${label} ${name}`);
  }
  if (!(latMin < latMax) || latMin < -90 || latMax > 90) {
    throw new RangeError(`${label} latitude bounds`);
  }
  const span = lonMax - lonMin;
  if (!(span > 0) || span > 360) throw new RangeError(`${label} longitude span`);
  return {
    latMin, latMax, lonMin, lonMax,
    latSpan: latMax - latMin,
    lonSpan: span,
    lonCenter: 0.5 * (lonMin + lonMax),
  };
}

function validateLayer(layer, label) {
  if (!layer || typeof layer !== 'object') throw new TypeError(label);
  positiveInt(layer.width, `${label} width`, MAX_EDGE);
  positiveInt(layer.height, `${label} height`, MAX_EDGE);
  const bounds = validateBounds(layer.bounds, label);
  const need = layer.width * layer.height * 4;
  if (!(layer.data instanceof Uint8Array || layer.data instanceof Uint8ClampedArray) || layer.data.length !== need) {
    throw new TypeError(`${label} data must be RGBA8 of length ${need}`);
  }
  return { width: layer.width, height: layer.height, data: layer.data, bounds };
}

function validateLayerList(list, label, required) {
  if (!Array.isArray(list)) throw new TypeError(`${label} must be an array`);
  if (list.length > (required ? MAX_LAYERS : 8) || (required && list.length < 1)) {
    throw new RangeError(`${label} count budget`);
  }
  return list.map((layer, i) => validateLayer(layer, `${label}[${i}]`));
}

/** Half-open match after longitude unwrap about the layer center. */
function containsHalfOpen(bounds, lat, lon) {
  const lonU = unwrapLon(lon, bounds.lonCenter);
  return lat >= bounds.latMin && lat < bounds.latMax
    && lonU >= bounds.lonMin && lonU < bounds.lonMax;
}

/** Inclusive match for detail influence / edge distance. */
function containsInclusive(bounds, lat, lon) {
  const lonU = unwrapLon(lon, bounds.lonCenter);
  return lat >= bounds.latMin && lat <= bounds.latMax
    && lonU >= bounds.lonMin && lonU <= bounds.lonMax;
}

function lonLatOfTexel(layer, ix, iy) {
  const { bounds, width, height } = layer;
  return {
    lat: bounds.latMax - (iy + 0.5) * bounds.latSpan / height,
    lon: bounds.lonMin + (ix + 0.5) * bounds.lonSpan / width,
  };
}

function readStraight(layer, ix, iy, rgb, alpha, slot) {
  const i = (iy * layer.width + ix) * 4;
  const d = layer.data;
  rgb[slot] = DECODE[d[i]];
  rgb[slot + 1] = DECODE[d[i + 1]];
  rgb[slot + 2] = DECODE[d[i + 2]];
  alpha[slot / 3] = d[i + 3] / 255;
}

function findParentAt(parents, lat, lon) {
  let found = -1;
  for (let i = 0; i < parents.length; i++) {
    if (containsHalfOpen(parents[i].bounds, lat, lon)) {
      if (found >= 0) throw new Error('overlapping geographic parents');
      found = i;
    }
  }
  return found;
}

function tapFromParents(parents, primary, ix, iy, rgb, alpha, slot, clampMissing = true) {
  if (ix >= 0 && iy >= 0 && ix < primary.width && iy < primary.height) {
    readStraight(primary, ix, iy, rgb, alpha, slot);
    return;
  }
  const { lat, lon } = lonLatOfTexel(primary, ix, iy);
  const idx = findParentAt(parents, lat, lon);
  if (idx >= 0 && parents[idx] !== primary) {
    const layer = parents[idx];
    const lonU = unwrapLon(lon, layer.bounds.lonCenter);
    const gx = (lonU - layer.bounds.lonMin) / layer.bounds.lonSpan * layer.width - 0.5;
    const gy = (layer.bounds.latMax - lat) / layer.bounds.latSpan * layer.height - 0.5;
    const sx = Math.max(0, Math.min(layer.width - 1, Math.round(gx)));
    const sy = Math.max(0, Math.min(layer.height - 1, Math.round(gy)));
    readStraight(layer, sx, sy, rgb, alpha, slot);
    return;
  }
  if (!clampMissing) {
    rgb[slot] = 0; rgb[slot + 1] = 0; rgb[slot + 2] = 0; alpha[slot / 3] = 0;
    return;
  }
  // No adjacent parent for this tap: clamp on the matched parent (do not invent black).
  const cx = Math.max(0, Math.min(primary.width - 1, ix));
  const cy = Math.max(0, Math.min(primary.height - 1, iy));
  readStraight(primary, cx, cy, rgb, alpha, slot);
}

const TAP_RGB = new Float64Array(12);
const TAP_A = new Float64Array(4);
const TAP_X = [0, 1, 0, 1];
const TAP_Y = [0, 0, 1, 1];

/** Bilinear sample: unpremultiplied linear RGB + coverage from straight-alpha sRGB. */
function sampleBilinear(layer, lat, lon, rgbOut, covOut, parents, detailNeighbors) {
  const lonU = unwrapLon(lon, layer.bounds.lonCenter);
  const gx = (lonU - layer.bounds.lonMin) / layer.bounds.lonSpan * layer.width - 0.5;
  const gy = (layer.bounds.latMax - lat) / layer.bounds.latSpan * layer.height - 0.5;
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const fx = gx - x0;
  const fy = gy - y0;
  let cr = 0, cg = 0, cb = 0, ca = 0;
  for (let t = 0; t < 4; t++) {
    const w = (TAP_X[t] ? fx : 1 - fx) * (TAP_Y[t] ? fy : 1 - fy);
    if (w === 0) continue;
    const ix = x0 + TAP_X[t];
    const iy = y0 + TAP_Y[t];
    if (parents) {
      tapFromParents(parents, layer, ix, iy, TAP_RGB, TAP_A, t * 3);
    } else if (detailNeighbors) {
      tapFromParents(detailNeighbors, layer, ix, iy, TAP_RGB, TAP_A, t * 3, false);
    } else if (ix < 0 || iy < 0 || ix >= layer.width || iy >= layer.height) {
      TAP_RGB[t * 3] = 0; TAP_RGB[t * 3 + 1] = 0; TAP_RGB[t * 3 + 2] = 0; TAP_A[t] = 0;
    } else {
      readStraight(layer, ix, iy, TAP_RGB, TAP_A, t * 3);
    }
    const a = TAP_A[t];
    cr += TAP_RGB[t * 3] * a * w;
    cg += TAP_RGB[t * 3 + 1] * a * w;
    cb += TAP_RGB[t * 3 + 2] * a * w;
    ca += a * w;
  }
  covOut[0] = ca;
  if (ca > 0) {
    rgbOut[0] = cr / ca; rgbOut[1] = cg / ca; rgbOut[2] = cb / ca;
  } else {
    rgbOut[0] = 0; rgbOut[1] = 0; rgbOut[2] = 0;
  }
}

function detailSupported(neighbors, layer, lat, lon) {
  return neighbors.some(other => other !== layer && containsHalfOpen(other.bounds, lat, lon));
}

function edgeFeather(layer, lat, lon, featherTexels, neighbors) {
  if (!(featherTexels > 0)) return 1;
  const lonU = unwrapLon(lon, layer.bounds.lonCenter);
  const x = (lonU - layer.bounds.lonMin) / layer.bounds.lonSpan * layer.width;
  const y = (layer.bounds.latMax - lat) / layer.bounds.latSpan * layer.height;
  let left = x, right = layer.width - x, top = y, bottom = layer.height - y;
  const dx = layer.bounds.lonSpan / (layer.width * 1000);
  const dy = layer.bounds.latSpan / (layer.height * 1000);
  if (left < featherTexels && detailSupported(neighbors, layer, lat, layer.bounds.lonMin - dx)) left = Infinity;
  if (right < featherTexels && detailSupported(neighbors, layer, lat, layer.bounds.lonMax + dx)) right = Infinity;
  if (top < featherTexels && detailSupported(neighbors, layer, layer.bounds.latMax + dy, lon)) top = Infinity;
  if (bottom < featherTexels && detailSupported(neighbors, layer, layer.bounds.latMin - dy, lon)) bottom = Infinity;
  const dist = Math.min(left, right, top, bottom);
  if (dist <= 0) return 0;
  if (dist >= featherTexels) return 1;
  const t = dist / featherTexels;
  return t * t * (3 - 2 * t);
}

/**
 * Compose geographic parent imagery with optional detail overlays.
 * @returns {Uint8ClampedArray} opaque sRGB RGBA8
 */
export function composeGeographicImagery({
  width, height, bounds, parents, details = [], edgeFeatherTexels = 16,
} = {}) {
  positiveInt(width, 'width', MAX_EDGE);
  positiveInt(height, 'height', MAX_EDGE);
  const targetBounds = validateBounds(bounds, 'target');
  const parentLayers = validateLayerList(parents, 'parents', true);
  const detailLayers = validateLayerList(details, 'details', false);
  for (const layer of detailLayers) layer.neighbors = detailLayers.filter(other =>
    Math.abs(other.bounds.lonSpan / other.width - layer.bounds.lonSpan / layer.width) < 1e-12
    && Math.abs(other.bounds.latSpan / other.height - layer.bounds.latSpan / layer.height) < 1e-12);
  finiteNumber(edgeFeatherTexels, 'edgeFeatherTexels');
  if (edgeFeatherTexels < 0) throw new RangeError('edgeFeatherTexels');

  const out = new Uint8ClampedArray(width * height * 4);
  const parentRgb = new Float64Array(3);
  const detailRgb = new Float64Array(3);
  const cov = new Float64Array(1);

  for (let row = 0; row < height; row++) {
    const lat = targetBounds.latMax - (row + 0.5) * targetBounds.latSpan / height;
    for (let col = 0; col < width; col++) {
      const lon = targetBounds.lonMin + (col + 0.5) * targetBounds.lonSpan / width;
      const pIdx = findParentAt(parentLayers, lat, lon);
      if (pIdx < 0) throw new Error('no geographic parent for target texel');
      sampleBilinear(parentLayers[pIdx], lat, lon, parentRgb, cov, parentLayers);
      if (Math.abs(cov[0] - 1) > COVERAGE_EPS) {
        throw new Error('parent coverage must be opaque');
      }
      let r = parentRgb[0], g = parentRgb[1], b = parentRgb[2];
      for (let d = 0; d < detailLayers.length; d++) {
        const detail = detailLayers[d];
        if (!containsInclusive(detail.bounds, lat, lon)) continue;
        sampleBilinear(detail, lat, lon, detailRgb, cov, null, detail.neighbors);
        const w = cov[0] * edgeFeather(detail, lat, lon, edgeFeatherTexels, detail.neighbors);
        if (w <= 0) continue;
        r = r * (1 - w) + detailRgb[0] * w;
        g = g * (1 - w) + detailRgb[1] * w;
        b = b * (1 - w) + detailRgb[2] * w;
      }
      const o = (row * width + col) * 4;
      out[o] = ENCODE[Math.max(0, Math.min(65535, Math.round(r * 65535)))];
      out[o + 1] = ENCODE[Math.max(0, Math.min(65535, Math.round(g * 65535)))];
      out[o + 2] = ENCODE[Math.max(0, Math.min(65535, Math.round(b * 65535)))];
      out[o + 3] = 255;
    }
  }
  return out;
}
