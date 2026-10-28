// CPU experiment only. No runtime renderer imports or GPU resource ownership.
export const EARTH_AIR = Object.freeze({ radius: 6371000, thickness: 100000, scaleHeight: 8500 });

function model(parameters) {
  for (const key of ['radius', 'thickness', 'scaleHeight']) {
    if (!Number.isFinite(parameters?.[key]) || parameters[key] <= 0) throw new RangeError(key);
  }
  return Object.freeze({ radius: parameters.radius, thickness: parameters.thickness, scaleHeight: parameters.scaleHeight });
}

export function horizonCosine(radius, altitude) {
  return -Math.sqrt(altitude * (2 * radius + altitude)) / (radius + altitude);
}

function query(parameters, altitude, cosine) {
  if (!Number.isFinite(altitude) || altitude < 0 || altitude > parameters.thickness
    || !Number.isFinite(cosine) || cosine < -1 || cosine > 1) throw new RangeError('Atmosphere query');
  return cosine >= horizonCosine(parameters.radius, altitude);
}

export function opticalDepth(parameters, altitude, cosine, samples = 4) {
  const p = model(parameters);
  if (!Number.isSafeInteger(samples) || samples < 1 || samples > 65536) throw new RangeError('samples');
  if (!query(p, altitude, cosine)) return null;
  const r = p.radius + altitude;
  const b = r * cosine;
  const c = (p.thickness - altitude) * (2 * p.radius + p.thickness + altitude);
  const root = Math.sqrt(b * b + c);
  const length = b >= 0 ? (c === 0 ? 0 : c / (root + b)) : root - b;
  const step = length / samples;
  let depth = 0;
  for (let i = 0; i < samples; i++) {
    const s = (i + 0.5) * step;
    const radiusAtSample = Math.hypot(r + s * cosine, s * Math.sqrt(Math.max(0, 1 - cosine * cosine)));
    // Rationalized radial height avoids subtracting two planetary distances.
    const h = (altitude * (2 * p.radius + altitude) + s * (2 * r * cosine + s))
      / (radiusAtSample + p.radius);
    depth += Math.exp(-Math.max(h, 0) / p.scaleHeight) * step;
  }
  return depth;
}

export function buildOpticalDepthTable(parameters = EARTH_AIR, { width = 256, height = 64, samples = 4 } = {}) {
  const p = model(parameters);
  if (![width, height].every(n => Number.isSafeInteger(n) && n >= 2 && n <= 2048)
    || width * height > 1048576) throw new RangeError('Table dimensions');
  if (!Number.isSafeInteger(samples) || samples < 1 || samples > 65536) throw new RangeError('samples');
  const data = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const h = p.thickness * (y / (height - 1)) ** 2;
    const horizon = horizonCosine(p.radius, h);
    for (let x = 0; x < width; x++) {
      const mu = horizon + (1 - horizon) * (x / (width - 1)) ** 2;
      data[y * width + x] = opticalDepth(p, h, Math.min(mu, 1), samples);
    }
  }
  return Object.freeze({ parameters: p, width, height, samples, data });
}

export function sampleOpticalDepthTable(table, altitude, cosine) {
  const p = table.parameters;
  if (!query(p, altitude, cosine)) return null;
  const horizon = horizonCosine(p.radius, altitude);
  const u = Math.sqrt(Math.max(0, (cosine - horizon) / (1 - horizon))) * (table.width - 1);
  const v = Math.sqrt(altitude / p.thickness) * (table.height - 1);
  const x = Math.min(Math.floor(u), table.width - 2);
  const y = Math.min(Math.floor(v), table.height - 2);
  const fx = Math.min(u - x, 1), fy = Math.min(v - y, 1);
  const a = table.data[y * table.width + x] * (1 - fx) + table.data[y * table.width + x + 1] * fx;
  const b = table.data[(y + 1) * table.width + x] * (1 - fx) + table.data[(y + 1) * table.width + x + 1] * fx;
  return a * (1 - fy) + b * fy;
}
