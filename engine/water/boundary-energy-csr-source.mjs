/** Derive indexed CSR WGSL from the all-pairs boundary energy module. Not a second numerical kernel. */
const MAX_COMBINED = 65536;
const MAX_EDGES = 16_000_000;

function fail(reason) {
  throw new Error(`boundary energy CSR ${reason}`);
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

const DENSITY_PAIRS = `  var sumB = 0.0;
  for (var j = 0u; j < n; j++) {
    if (j >= params.control.z) { fail(); return; }`;

const DENSITY_CSR = `  var sumB = 0.0;
  if (n >= arrayLength(&offsets) || i + 1u >= arrayLength(&offsets)) { fail(); return; }
  let start = offsets[i];
  let end = offsets[i + 1u];
  let last = offsets[n];
  if (start > end || end > last || (end - start) > n) { fail(); return; }
  var previous = 0xffffffffu;
  var sawSelf = false;
  for (var edge = start; edge < end; edge++) {
    if (edge >= arrayLength(&neighbors)) { fail(); return; }
    let j = neighbors[edge];
    if (j >= n || (previous != 0xffffffffu && j <= previous)) { fail(); return; }
    previous = j;
    if (j == i) { sawSelf = true; }`;

const FORCE_PAIRS = `  var force = vec3f(0.0);
  for (var j = 0u; j < n; j++) {
    if (j >= params.control.z) { fail(); return; }
    atomicAdd(&status[2], 1u); // All candidate records, not just in-support neighbors.`;

const FORCE_CSR = `  var force = vec3f(0.0);
  if (n >= arrayLength(&offsets) || i + 1u >= arrayLength(&offsets)) { fail(); return; }
  let start = offsets[i];
  let end = offsets[i + 1u];
  let last = offsets[n];
  if (start > end || end > last || (end - start) > n) { fail(); return; }
  var previous = 0xffffffffu;
  for (var edge = start; edge < end; edge++) {
    if (edge >= arrayLength(&neighbors)) { fail(); return; }
    let j = neighbors[edge];
    if (j >= n || (previous != 0xffffffffu && j <= previous)) { fail(); return; }
    previous = j;
    // Count completed rows once; avoid one contended atomic for every edge.`;

export const BOUNDARY_ENERGY_CSR_LIMITS = Object.freeze({
  maxCombined: MAX_COMBINED,
  maxEdges: MAX_EDGES,
});

export const BOUNDARY_ENERGY_CSR_ANCHORS = Object.freeze([
  Object.freeze({
    id: 'abi-control', count: 1,
    needle: '// ABI 64B: control(countF,countB,maxVisits,0), physical(spacing,epsilon,0,0),',
    next: '// ABI 64B: control(countF,countB,maxEdges,0), physical(spacing,epsilon,0,0),',
  }),
  Object.freeze({
    id: 'csr-bindings', count: 1,
    needle: '@group(0) @binding(6) var<storage, read> frozen: array<vec4f>;',
    next: `@group(0) @binding(6) var<storage, read> frozen: array<vec4f>;
@group(0) @binding(7) var<storage, read> offsets: array<u32>;
@group(0) @binding(8) var<storage, read> neighbors: array<u32>;`,
  }),
  Object.freeze({
    id: 'combined-count', count: 1,
    needle: `fn combinedCount() -> u32 {
  let f = params.control.x;
  let b = params.control.y;
  if (f > 512u || b > 512u) { return 0xffffffffu; }
  let n = f + b;
  if (n > 512u) { return 0xffffffffu; }
  return n;
}`,
    next: `fn combinedCount() -> u32 {
  let f = params.control.x;
  let b = params.control.y;
  if (f > 65536u || b > 65536u) { return 0xffffffffu; }
  let n = f + b;
  if (n > 65536u) { return 0xffffffffu; }
  return n;
}`,
  }),
  Object.freeze({
    id: 'clear-limits', count: 1,
    needle: `  if (n == 0xffffffffu || c.z == 0u || c.z > 512u || n > c.z ||
      c.w != 0u ||
      r.x != 0u || r.y != 0u || r.z != 0u || r.w != 0u ||
      !finite4(p) || p.x <= 0.0 || p.y <= 0.0 || p.z != 0.0 || p.w != 0.0 ||
      !finite4(g) || g.x < 0.0 || g.y < 0.0 || g.z < 0.0 || g.w < 0.0 ||
      arrayLength(&positions) < n || arrayLength(&positions) > 512u ||
      arrayLength(&densities) < n || arrayLength(&densities) > 512u ||
      arrayLength(&candidate) < n || arrayLength(&candidate) > 512u ||
      arrayLength(&published) < n || arrayLength(&published) > 512u ||
      arrayLength(&published) != arrayLength(&frozen)) { fail(); return; }`,
    next: `  if (n == 0xffffffffu || c.z == 0u || c.z > 16000000u ||
      c.w != 0u ||
      r.x != 0u || r.y != 0u || r.z != 0u || r.w != 0u ||
      !finite4(p) || p.x <= 0.0 || p.y <= 0.0 || p.z != 0.0 || p.w != 0.0 ||
      !finite4(g) || g.x < 0.0 || g.y < 0.0 || g.z < 0.0 || g.w < 0.0 ||
      arrayLength(&positions) < n || arrayLength(&positions) > 65536u ||
      arrayLength(&densities) < n || arrayLength(&densities) > 65536u ||
      arrayLength(&candidate) < n || arrayLength(&candidate) > 65536u ||
      arrayLength(&published) < n || arrayLength(&published) > 65536u ||
      arrayLength(&published) != arrayLength(&frozen) ||
      arrayLength(&offsets) != n + 1u ||
      arrayLength(&neighbors) < 1u || arrayLength(&neighbors) > c.z ||
      offsets[0] != 0u || offsets[n] > arrayLength(&neighbors)) { fail(); return; }`,
  }),
  Object.freeze({ id: 'density-row', count: 1, needle: DENSITY_PAIRS, next: DENSITY_CSR }),
  Object.freeze({ id: 'density-self', count: 1,
    needle: '  let vapor = 1.0 - sumF - sumB;',
    next: '  if (!sawSelf) { fail(); return; }\n  let vapor = 1.0 - sumF - sumB;',
  }),
  Object.freeze({ id: 'force-row', count: 1, needle: FORCE_PAIRS, next: FORCE_CSR }),
  Object.freeze({ id: 'force-visits', count: 1,
    needle: '  candidate[i] = vec4f(force, 0.0);',
    next: '  atomicAdd(&status[2], end - start);\n  candidate[i] = vec4f(force, 0.0);',
  }),
  Object.freeze({
    id: 'publish-visits', count: 1,
    needle: `  let accepted = count != 0xffffffffu &&
    atomicLoad(&status[0]) == 0u &&
    atomicLoad(&status[1]) == count && atomicLoad(&status[2]) == count * count &&
    atomicLoad(&status[3]) == count;`,
    next: `  let accepted = count != 0xffffffffu &&
    arrayLength(&offsets) == count + 1u &&
    arrayLength(&neighbors) >= 1u &&
    arrayLength(&neighbors) <= params.control.z &&
    offsets[0] == 0u &&
    offsets[count] <= arrayLength(&neighbors) &&
    atomicLoad(&status[0]) == 0u &&
    atomicLoad(&status[1]) == count && atomicLoad(&status[2]) == offsets[count] &&
    atomicLoad(&status[3]) == count;`,
  }),
]);

export const BOUNDARY_ENERGY_CSR_REPLACEMENT_COUNT = BOUNDARY_ENERGY_CSR_ANCHORS
  .reduce((sum, anchor) => sum + anchor.count, 0);

function assertAssembled(source) {
  if (source.includes('512u') || source.includes('maxVisits') || source.includes('count * count')
    || source.includes('for (var j = 0u; j < n; j++)')) fail('stale all-pairs contract');
  if (source.includes('@group(0) @binding(9)') || countNeedle(source, '@group(0) @binding(7)') !== 1
    || countNeedle(source, '@group(0) @binding(8)') !== 1) fail('CSR binding contract');
  if ((source.match(/@compute @workgroup_size\(64\)/g) || []).length !== 4
    || countNeedle(source, 'fn clearSurfaceTension(') !== 1
    || countNeedle(source, 'fn densitySurfaceTension(') !== 1
    || countNeedle(source, 'fn forceSurfaceTension(') !== 1
    || countNeedle(source, 'fn publishSurfaceTension(') !== 1) fail('entry names');
  if (countNeedle(source, 'fn shape(') !== 1 || countNeedle(source, 'fn shapeDerivative(') !== 1
    || countNeedle(source, 'fn pairWeight(') !== 1
    || countNeedle(source, 'let forcePrefactor = 2.0 * params.physical.x / 81.0;') !== 1
    || countNeedle(source, 'candidate[i] = vec4f(force, 0.0);') !== 1) fail('numerical body');
  if (countNeedle(source, 'if (!sawSelf) { fail(); return; }') !== 1
    || countNeedle(source, 'atomicAdd(&status[2], end - start);') !== 1
    || countNeedle(source, 'atomicLoad(&status[2]) == offsets[count]') !== 1
    || countNeedle(source, 'c.z > 16000000u') !== 1
    || (source.match(/65536u/g) || []).length !== 7) fail('CSR guards');
}

/** Indexed WGSL. Host supplies a complete frozen f32 CSR; this does not prove spatial completeness. */
export function assembleBoundaryEnergyCsr(source) {
  if (typeof source !== 'string' || !source.trim()) fail('missing source');
  let next = source.replaceAll('\r\n', '\n');
  if (next.includes('@group(0) @binding(7)') || next.includes('array<u32> offsets')
    || next.includes('sawSelf')) fail('already indexed');
  let replacements = 0;
  for (const anchor of BOUNDARY_ENERGY_CSR_ANCHORS) {
    next = replaceCounted(next, anchor.needle, anchor.next, anchor.count);
    replacements += anchor.count;
  }
  if (replacements !== BOUNDARY_ENERGY_CSR_REPLACEMENT_COUNT) fail('replacement count');
  assertAssembled(next);
  return next;
}
