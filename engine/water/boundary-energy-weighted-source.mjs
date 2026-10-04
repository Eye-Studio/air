/** Volume-weighted CSR specialization of indexed boundary energy. Not a second kernel. */
import { assembleBoundaryEnergyCsr } from './boundary-energy-csr-source.mjs';

const F32_MIN_NORMAL = '1.1754943508222875e-38';

function fail(reason) {
  throw new Error(`weighted boundary energy CSR ${reason}`);
}

function countNeedle(source, needle) {
  if (typeof needle !== 'string' || !needle) fail('empty source anchor');
  let count = 0, from = 0;
  while (true) {
    const at = source.indexOf(needle, from);
    if (at < 0) return count;
    count += 1;
    from = at + needle.length;
  }
}

function replaceCounted(source, needle, next, expected) {
  if (countNeedle(source, needle) !== expected) fail(`changed source anchor count ${expected}`);
  return source.split(needle).join(next);
}

function stripLineComments(source) {
  return source.split('\n').map((line) => {
    const at = line.indexOf('//');
    return at < 0 ? line : line.slice(0, at);
  }).join('\n');
}

function extractFunctions(source) {
  const functions = new Map();
  let from = 0;
  while (true) {
    const at = source.indexOf('\nfn ', from);
    const start = at < 0 && source.startsWith('fn ') ? 0 : at < 0 ? -1 : at + 1;
    if (start < 0) return functions;
    const nameStart = start + 3;
    const paren = source.indexOf('(', nameStart);
    const name = source.slice(nameStart, paren).trim();
    const brace = source.indexOf('{', paren);
    let depth = 0, end = brace;
    for (; end < source.length; end++) {
      if (source[end] === '{') depth += 1;
      else if (source[end] === '}') {
        depth -= 1;
        if (depth === 0) { end += 1; break; }
      }
    }
    functions.set(name, source.slice(brace, end));
    from = end;
  }
}

function reachableFunctions(functions, entry) {
  const seen = new Set();
  const stack = [entry];
  while (stack.length) {
    const name = stack.pop();
    if (seen.has(name) || !functions.has(name)) continue;
    seen.add(name);
    const body = functions.get(name);
    for (const other of functions.keys()) {
      if (other === name) continue;
      if (new RegExp(`\\b${other}\\s*\\(`).test(body)) stack.push(other);
    }
  }
  return seen;
}

function parseBindingDecls(source) {
  const decls = [];
  const re = /@group\(0\) @binding\((\d+)\) var<([^>]+)> (\w+)/g;
  let match;
  while ((match = re.exec(source))) {
    decls.push({
      index: Number(match[1]),
      storage: /\bstorage\b/.test(match[2]),
      name: match[3],
    });
  }
  return decls;
}

/** Actual WGSL identifier reachability from an entry, including callees. */
export function weightedBoundaryEnergyEntryBindings(source, entry) {
  if (typeof source !== 'string' || !source.trim()) fail('missing source');
  const code = stripLineComments(source.replaceAll('\r\n', '\n'));
  const functions = extractFunctions(code);
  if (!functions.has(entry)) fail(`missing entry ${entry}`);
  const used = reachableFunctions(functions, entry);
  const indices = [];
  for (const decl of parseBindingDecls(code)) {
    const ident = new RegExp(`\\b${decl.name}\\b`);
    for (const name of used) {
      if (ident.test(functions.get(name))) {
        indices.push(decl.index);
        break;
      }
    }
  }
  return Object.freeze(indices.slice().sort((a, b) => a - b));
}

const CLEAR_LENGTHS = `      arrayLength(&positions) < n || arrayLength(&positions) > 65536u ||
      arrayLength(&densities) < n || arrayLength(&densities) > 65536u ||
      arrayLength(&candidate) < n || arrayLength(&candidate) > 65536u ||
      arrayLength(&published) < n || arrayLength(&published) > 65536u ||`;

const DENSITY_REST = `  let v0 = volume();
  let w0 = kernelPrefactor();
  let countF = params.control.x;
  var sumF = 0.0;`;

const DENSITY_TERM = `    let pj = positions[j];
    let d = pi.xyz - pj.xyz;
    let r2 = dot(d, d);
    if (!validParticle(pj) || !finite3(d) || !finite(r2)) { fail(); return; }
    if (any(d != vec3f(0.0)) && r2 < ${F32_MIN_NORMAL}) { fail(); return; }
    let r = sqrt(r2);
    let q = r / h;
    if (!finite(r) || !finite(q)) { fail(); return; }
    if (q < 1.0) {
      let term = v0 * w0 * shape(q);`;

const FORCE_REST = `  let forcePrefactor = 2.0 * params.physical.x / 81.0;
  var force = vec3f(0.0);`;

const FORCE_NEIGHBOR = `    let pj = positions[j];
    let dj = densities[j];
    let delta = pi.xyz - pj.xyz;`;

export const WEIGHTED_BOUNDARY_ENERGY_BINDINGS = Object.freeze({
  clearSurfaceTension: Object.freeze([0, 1, 4, 5, 6, 7, 8, 9]),
  densitySurfaceTension: Object.freeze([0, 1, 2, 4, 7, 8, 9]),
  forceSurfaceTension: Object.freeze([0, 1, 2, 3, 4, 7, 8, 9]),
  publishSurfaceTension: Object.freeze([0, 3, 4, 5, 6, 7, 8]),
});

export const WEIGHTED_BOUNDARY_ENERGY_CSR_ANCHORS = Object.freeze([
  Object.freeze({
    id: 'volumes-binding', count: 1,
    needle: '@group(0) @binding(8) var<storage, read> neighbors: array<u32>;',
    next: `@group(0) @binding(8) var<storage, read> neighbors: array<u32>;
@group(0) @binding(9) var<storage, read> volumes: array<f32>;`,
  }),
  Object.freeze({
    id: 'clear-scratch', count: 1,
    needle: CLEAR_LENGTHS,
    next: `      arrayLength(&positions) < n || arrayLength(&positions) > 65536u ||
      arrayLength(&published) < n || arrayLength(&published) > 65536u ||
      arrayLength(&volumes) < n || arrayLength(&volumes) > 65536u ||`,
  }),
  Object.freeze({
    id: 'clear-rest-volume', count: 1,
    needle: '  if (!finite(h) || h <= 0.0 || !finite(v0) || v0 <= 0.0 ||',
    next: `  if (!finite(h) || h <= 0.0 || !finite(v0) || v0 < ${F32_MIN_NORMAL} ||`,
  }),
  Object.freeze({
    id: 'density-self-volume', count: 1,
    needle: DENSITY_REST,
    next: `  let v0 = volume();
  let w0 = kernelPrefactor();
  let volumePrefactor = v0 * w0;
  if (i >= arrayLength(&volumes) || !finite(v0) || v0 < ${F32_MIN_NORMAL} ||
      !finite(w0) || w0 <= 0.0 || !finite(volumePrefactor) || volumePrefactor < ${F32_MIN_NORMAL}) { fail(); return; }
  let vi = volumes[i];
  let ratioI = vi / v0;
  if (!finite(vi) || vi < ${F32_MIN_NORMAL} || !finite(ratioI) || ratioI < ${F32_MIN_NORMAL}) { fail(); return; }
  let countF = params.control.x;
  var sumF = 0.0;`,
  }),
  Object.freeze({
    id: 'density-neighbor-volume', count: 1,
    needle: DENSITY_TERM,
    next: `    if (j >= arrayLength(&volumes)) { fail(); return; }
    let vj = volumes[j];
    let ratioJ = vj / v0;
    if (!finite(vj) || vj < ${F32_MIN_NORMAL} || !finite(ratioJ) || ratioJ < ${F32_MIN_NORMAL}) { fail(); return; }
    let pj = positions[j];
    let d = pi.xyz - pj.xyz;
    let r2 = dot(d, d);
    if (!validParticle(pj) || !finite3(d) || !finite(r2)) { fail(); return; }
    if (any(d != vec3f(0.0)) && r2 < ${F32_MIN_NORMAL}) { fail(); return; }
    let r = sqrt(r2);
    let q = r / h;
    if (!finite(r) || !finite(q)) { fail(); return; }
    if (q < 1.0) {
      let term = volumePrefactor * ratioJ * shape(q);`,
  }),
  Object.freeze({
    id: 'force-self-volume', count: 1,
    needle: FORCE_REST,
    next: `  let forcePrefactor = 2.0 * params.physical.x / 81.0;
  let v0 = volume();
  if (i >= arrayLength(&volumes) || !finite(v0) || v0 < ${F32_MIN_NORMAL} ||
      !finite(forcePrefactor)) { fail(); return; }
  let vi = volumes[i];
  let ratioI = vi / v0;
  if (!finite(vi) || vi < ${F32_MIN_NORMAL} || !finite(ratioI) || ratioI < ${F32_MIN_NORMAL}) { fail(); return; }
  var force = vec3f(0.0);`,
  }),
  Object.freeze({
    id: 'force-neighbor-volume', count: 1,
    needle: FORCE_NEIGHBOR,
    next: `    if (j >= arrayLength(&volumes)) { fail(); return; }
    let vj = volumes[j];
    let ratioJ = vj / v0;
    if (!finite(vj) || vj < ${F32_MIN_NORMAL} || !finite(ratioJ) || ratioJ < ${F32_MIN_NORMAL}) { fail(); return; }
    let pj = positions[j];
    let dj = densities[j];
    let delta = pi.xyz - pj.xyz;`,
  }),
  Object.freeze({
    id: 'scaled-soft-weight', count: 1,
    needle: `fn softWeight(c: f32, epsilon: f32) -> f32 {
  if (c <= 0.0) { return 0.0; }
  return c / sqrt(c * c + epsilon * epsilon);
}`,
    next: `fn softWeight(c: f32, epsilon: f32) -> f32 {
  if (c <= 0.0) { return 0.0; }
  let scale = max(c, epsilon);
  let x = c / scale;
  let y = epsilon / scale;
  return x / sqrt(x * x + y * y);
}`,
  }),
  Object.freeze({
    id: 'force-scale', count: 1,
    needle: '      let scale = forcePrefactor * wPair * derivative;',
    next: `      let pairRatio = ratioI * ratioJ;
      if (!finite(pairRatio) || pairRatio < ${F32_MIN_NORMAL}) { fail(); return; }
      let weightedPrefactor = forcePrefactor * pairRatio;
      if (!finite(weightedPrefactor) || weightedPrefactor < ${F32_MIN_NORMAL}) { fail(); return; }
      let scale = weightedPrefactor * wPair * derivative;
      if (wPair != 0.0 && derivative != 0.0 && abs(scale) < ${F32_MIN_NORMAL}) { fail(); return; }`,
  }),
]);

export const WEIGHTED_BOUNDARY_ENERGY_CSR_REPLACEMENT_COUNT = WEIGHTED_BOUNDARY_ENERGY_CSR_ANCHORS
  .reduce((sum, anchor) => sum + anchor.count, 0);

function assertAssembled(source) {
  if (countNeedle(source, '@group(0) @binding(9)') !== 1
    || countNeedle(source, 'var<storage, read> volumes: array<f32>;') !== 1)
    fail('volumes binding');
  if (source.includes('arrayLength(&densities)') || source.includes('arrayLength(&candidate)'))
    fail('clear scratch contract');
  if (countNeedle(source, 'let term = v0 * w0 * shape(q);') !== 0
    || countNeedle(source, 'let scale = forcePrefactor * wPair * derivative;') !== 0)
    fail('unweighted scale');
  if (countNeedle(source, 'let term = volumePrefactor * ratioJ * shape(q);') !== 1
    || countNeedle(source, 'let scale = weightedPrefactor * wPair * derivative;') !== 1)
    fail('weighted scale');
  if (countNeedle(source, 'fn shape(') !== 1 || countNeedle(source, 'fn shapeDerivative(') !== 1
    || countNeedle(source, 'fn pairWeight(') !== 1
    || countNeedle(source, 'let forcePrefactor = 2.0 * params.physical.x / 81.0;') !== 1)
    fail('numerical body');
  if ((source.match(/@compute @workgroup_size\(64\)/g) || []).length !== 4
    || countNeedle(source, 'fn clearSurfaceTension(') !== 1
    || countNeedle(source, 'fn densitySurfaceTension(') !== 1
    || countNeedle(source, 'fn forceSurfaceTension(') !== 1
    || countNeedle(source, 'fn publishSurfaceTension(') !== 1) fail('entry names');
  if (countNeedle(source, 'if (!sawSelf) { fail(); return; }') !== 1
    || countNeedle(source, 'atomicAdd(&status[2], end - start);') !== 1
    || countNeedle(source, 'atomicLoad(&status[2]) == offsets[count]') !== 1
    || countNeedle(source, 'c.z > 16000000u') !== 1
    || countNeedle(source, 'published[i] = frozen[i]') !== 1) fail('CSR guards');
  if (source.includes('512u') || source.includes('maxVisits') || source.includes('count * count')
    || source.includes('for (var j = 0u; j < n; j++)')) fail('stale all-pairs contract');
  for (const [entry, expected] of Object.entries(WEIGHTED_BOUNDARY_ENERGY_BINDINGS)) {
    const used = weightedBoundaryEnergyEntryBindings(source, entry);
    if (used.length !== expected.length || used.some((binding, i) => binding !== expected[i]))
      fail(`entry bindings ${entry}`);
    const storage = used.filter((binding) => binding !== 0);
    if (storage.length > 8) fail(`storage count ${entry}`);
  }
}

/** Weighted indexed WGSL. Host supplies separate m^3 volumes; position.w stays opaque. */
export function assembleWeightedBoundaryEnergyCsr(source) {
  const indexed = assembleBoundaryEnergyCsr(source);
  if (indexed.includes('@group(0) @binding(9)') || indexed.includes('array<f32> volumes')
    || indexed.includes('volumePrefactor') || indexed.includes('pairRatio')) fail('already weighted');
  let next = indexed;
  let replacements = 0;
  for (const anchor of WEIGHTED_BOUNDARY_ENERGY_CSR_ANCHORS) {
    next = replaceCounted(next, anchor.needle, anchor.next, anchor.count);
    replacements += anchor.count;
  }
  if (replacements !== WEIGHTED_BOUNDARY_ENERGY_CSR_REPLACEMENT_COUNT) fail('replacement count');
  assertAssembled(next);
  return next;
}
