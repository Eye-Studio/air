// CPU diagnostic of a shell-truncated density model, NOT renderer admission.
// rho(h)=exp(-max(h,0)/S); interior optical metres are integrated analytically.
// This changes legacy four-point quadrature and outside-shell semantics.
const MODELS = new WeakSet(), TABLES = new WeakMap();
const F32_MAX = (2 - 2 ** -23) * 2 ** 127;
const MAPPING = 'distance-horizon-v1';
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
function integer(value, lo, hi, name) {
  if (!Number.isSafeInteger(value) || value < lo || value > hi) throw RangeError(name);
  return value;
}
function checkModel(model) {
  if (!MODELS.has(model)) throw TypeError('createOpticalDepthModel result required');
}
function checkQuery(model, h, mu) {
  checkModel(model);
  if (!Number.isFinite(h) || h < -model.radius || !Number.isFinite(model.radius + h)
    || !Number.isFinite(mu) || mu < -1 || mu > 1) throw RangeError('Optical depth query');
}
function horizon(model, h) {
  return -Math.sqrt(h * (2 * model.radius + h)) / (model.radius + h);
}

export function createOpticalDepthModel({ radius, thickness, scaleHeight, width = 256, height = 128, samples = 128 } = {}) {
  const parameters = { radius, thickness, scaleHeight };
  for (const key of Object.keys(parameters)) {
    const value = parameters[key], rounded = Math.fround(value);
    if (typeof value !== 'number' || !Number.isFinite(value) || !(rounded > 0) || !Number.isFinite(rounded)) throw RangeError(key);
    parameters[key] = rounded;
  }
  if (!Number.isFinite(Math.fround(2 * (parameters.radius + parameters.thickness)))) throw RangeError('Model diameter overflow');
  // Cover both the CPU sum and the producer's rounded f32 outer radius.
  const outer = Math.max(parameters.radius + parameters.thickness, Math.fround(parameters.radius + parameters.thickness));
  if (4 * outer * outer > F32_MAX) throw RangeError('Model squared diameter overflow');
  integer(width, 2, 1024, 'width'); integer(height, 2, 1024, 'height'); integer(samples, 1, 1024, 'samples');
  const rhoTop = Math.sqrt(parameters.thickness * (2 * parameters.radius + parameters.thickness));
  const groundSpan = 2 * parameters.radius * parameters.thickness / (rhoTop + parameters.thickness);
  if (!(groundSpan > 0 && Number.isFinite(groundSpan))) throw RangeError('Distance mapping span not representable');
  const key = 'od-v3:' + JSON.stringify([MAPPING, parameters.radius, parameters.thickness, parameters.scaleHeight, width, height, samples]);
  const model = Object.freeze({ version: 3, mapping: MAPPING, ...parameters, width, height, samples, key });
  MODELS.add(model); return model;
}

export function exteriorCoordinates(model, h, mu) {
  checkQuery(model, h, mu);
  if (h < 0 || h > model.thickness || mu < horizon(model, h)) throw RangeError('Unoccluded exterior domain');
  const R = model.radius, H = model.thickness, r = R + h, b = r * mu;
  const rho = Math.sqrt(h * (2 * R + h)), rhoTop = Math.sqrt(H * (2 * R + H));
  const dMin = H - h, span = rho + h + 2 * R * H / (rhoTop + H);
  // Rationalize dToTop-dMin directly: root^2-(b+dMin)^2 = 2*r*dMin*(1-mu).
  const a = b + dMin, residual = 2 * r * dMin * (1 - mu);
  const root = Math.hypot(a, Math.sqrt(residual));
  const offset = a >= 0 ? (residual === 0 ? 0 : residual / (root + a)) : root - a;
  const t = mu === horizon(model, h) ? 1 : clamp(offset / span, 0, 1);
  const u = t / (1 + Math.sqrt(Math.max(1 - t, 0)));
  return [u, Math.sqrt(h / H)];
}

export function exteriorQuery(model, u, v) {
  checkModel(model);
  if (!Number.isFinite(u) || !Number.isFinite(v) || u < 0 || u > 1 || v < 0 || v > 1) throw RangeError('LUT coordinates');
  const R = model.radius, H = model.thickness, h = H * v * v, edge = horizon(model, h);
  const rho = Math.sqrt(h * (2 * R + h)), rhoTop = Math.sqrt(H * (2 * R + H));
  const dMin = H - h, span = rho + h + 2 * R * H / (rhoTop + H), offset = u * (2 - u) * span;
  const distance = dMin + offset;
  // c-d^2 = 2*r*dMin-offset*(2*dMin+offset), without subtracting H-sized squares.
  const mu = distance === 0 ? 1 : u === 1 ? edge
    : (2 * (R + h) * dMin - offset * (2 * dMin + offset)) / (2 * (R + h) * distance);
  return { h, mu: clamp(mu, edge, 1) };
}

export function exteriorDepth(model, h, mu, samples = model.samples) {
  exteriorCoordinates(model, h, mu);
  integer(samples, 1, 65536, 'quadrature samples');
  const R = model.radius, r = R + h, b = r * mu;
  const c = (model.thickness - h) * (2 * R + model.thickness + h);
  const root = Math.sqrt(b * b + c);
  const length = b >= 0 ? (c === 0 ? 0 : c / (root + b)) : root - b;
  const step = length / samples, sine = Math.sqrt(Math.max(0, (1 - mu) * (1 + mu)));
  let depth = 0;
  for (let i = 0; i < samples; i++) {
    const distance = (i + .5) * step;
    const radial = Math.hypot(r + distance * mu, distance * sine);
    const altitude = (h * (2 * R + h) + distance * (2 * r * mu + distance)) / (radial + R);
    depth += Math.exp(-Math.max(altitude, 0) / model.scaleHeight) * step;
  }
  if (!Number.isFinite(depth) || depth < 0) throw RangeError('Exterior depth overflow');
  return depth;
}

export function buildOpticalDepthTable(model) {
  checkModel(model);
  const table = new Float32Array(model.width * model.height);
  for (let y = 0; y < model.height; y++) for (let x = 0; x < model.width; x++) {
    const q = exteriorQuery(model, x / (model.width - 1), y / (model.height - 1));
    const depth = Math.fround(exteriorDepth(model, q.h, q.mu));
    if (!Number.isFinite(depth)) throw RangeError('f32 table overflow');
    table[y * model.width + x] = depth;
  }
  Object.defineProperty(table, 'modelKey', { value: model.key, enumerable: false });
  // CPU-only exact integrity mirror: one extra table-sized allocation, and a
  // complete scan per public query. Not a proposed GPU residency mechanism.
  TABLES.set(table, { key: model.key, words: new Uint32Array(table.buffer).slice() });
  return table;
}

function checkTable(model, table) {
  const owned = TABLES.get(table);
  if (!(table instanceof Float32Array) || table.length !== model.width * model.height || !owned || owned.key !== model.key) {
    throw TypeError('Missing/stale optical depth table');
  }
  const words = new Uint32Array(table.buffer, table.byteOffset, table.length);
  for (let i = 0; i < words.length; i++) if (words[i] !== owned.words[i]) throw Error('Optical depth table integrity');
}
function lookup(model, table, h, mu) {
  if (h === model.thickness && mu >= 0) return 0;
  const [u, v] = exteriorCoordinates(model, h, mu), x = u * (model.width - 1), y = v * (model.height - 1);
  const ix = Math.min(Math.floor(x), model.width - 2), iy = Math.min(Math.floor(y), model.height - 2);
  const fx = x - ix, fy = y - iy, at = iy * model.width + ix;
  const a = table[at] * (1 - fx) + table[at + 1] * fx;
  const b = table[at + model.width] * (1 - fx) + table[at + model.width + 1] * fx;
  return a * (1 - fy) + b * fy;
}

function insideShell(model, table, h, mu) {
  const R = model.radius, r = R + h;
  if (r === 0) return R + lookup(model, table, 0, 1);
  const b = r * mu;
  if (h < 0) {
    const c = -h * (2 * R + h), root = Math.hypot(b, Math.sqrt(c));
    const distance = b >= 0 ? c / (root + b) : root - b;
    return distance + lookup(model, table, 0, clamp(root / R, 0, 1));
  }
  if (mu < horizon(model, h)) {
    const tangent = Math.sqrt(h * (2 * R + h));
    const root = Math.sqrt(Math.max(0, (-b - tangent) * (-b + tangent)));
    const tail = lookup(model, table, 0, clamp(root / R, 0, 1));
    return 2 * tail + 2 * root - lookup(model, table, h, -mu);
  }
  return lookup(model, table, h, mu);
}

export function sampleCompleteOpticalDepth(model, table, h, mu) {
  checkQuery(model, h, mu); checkTable(model, table);
  let depth;
  if (h > model.thickness) {
    const r = model.radius + h, outer = model.radius + model.thickness;
    if (mu >= 0) return 0;
    const impact = r * Math.sqrt(Math.max(0, (1 - mu) * (1 + mu)));
    if (impact >= outer) return 0;
    const entryMu = -Math.sqrt((outer - impact) * (outer + impact)) / outer;
    depth = insideShell(model, table, model.thickness, clamp(entryMu, -1, 0));
  } else depth = insideShell(model, table, h, mu);
  if (!Number.isFinite(depth) || depth < 0) throw RangeError('Complete depth overflow/nonnegative failure');
  return depth;
}

/** Independent direct line-coordinate midpoint integral. No LUT, exterior
 * helper, interior decomposition or legacy four-point fallback is used.
 */
export function referenceCompleteOpticalDepth(model, h, mu, samples = 16384) {
  checkQuery(model, h, mu); integer(samples, 1, 65536, 'reference samples');
  const r = model.radius + h, outer = model.radius + model.thickness;
  const impact = r * Math.sqrt(Math.max(0, (1 - mu) * (1 + mu)));
  if (h > model.thickness && (impact >= outer || mu >= 0)) return 0;
  // Inside the shell this positive residual also preserves tiny inward paths
  // at h=H, where computing Rt^2-impact^2 would lose the tangent chord.
  const residual = (model.thickness - h) * (2 * model.radius + model.thickness + h);
  const end = h <= model.thickness ? Math.hypot(r * mu, Math.sqrt(Math.max(0, residual)))
    : Math.sqrt((outer - impact) * (outer + impact));
  const start = h > model.thickness ? -end : r * mu;
  const step = Math.max(0, end - start) / samples;
  let depth = 0;
  for (let i = 0; i < samples; i++) {
    const axial = start + (i + .5) * step;
    const altitude = Math.hypot(impact, axial) - model.radius;
    depth += Math.exp(-Math.max(altitude, 0) / model.scaleHeight) * step;
  }
  if (!Number.isFinite(depth) || depth < 0) throw RangeError('Reference depth overflow');
  return depth;
}
