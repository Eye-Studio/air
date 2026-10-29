/**
 * Candidate-only atmosphere spatial layout: transpose sample/ray local axes and
 * widen to 16 rays/group so warp neighbors share sample height across pixels.
 * Not imported by ordinary hosts. Prior 4-ray cooperative C remains rejected.
 */

/** 192 AtmosphereSampleOptics * 48B + 16 paths * 8B + 2 * 16 f32 = 9472B (<16KiB). */
export const ATMOSPHERE_SPATIAL_WORKGROUP_BYTES = 192 * 48 + 16 * 8 + 2 * 16 * 4;
/** 16x16 invocations — portable workgroup baseline. */
export const ATMOSPHERE_SPATIAL_INVOCATIONS = 16 * 16;

const RAYS = 16;

function replaceOne(source, before, after) {
  const parts = source.split(before);
  if (parts.length !== 2) {
    throw new Error(`Atmosphere spatial layout policy changed: ${before}`);
  }
  return parts[0] + after + parts[1];
}

function workgroupAttribute(source) {
  const match = source.match(/@compute @workgroup_size\(\s*16\s*,\s*4\s*,\s*1\s*\)/);
  if (!match || source.indexOf(match[0], source.indexOf(match[0]) + match[0].length) >= 0) {
    throw new Error('Atmosphere spatial layout policy changed: @workgroup_size(16, 4, 1)');
  }
  return match[0];
}

function entryRange(source) {
  const marker = 'fn atmosphereMain(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_id) local: vec3u)';
  const start = source.indexOf(marker);
  if (start < 0 || source.indexOf(marker, start + marker.length) >= 0) {
    throw new Error('Atmosphere spatial layout policy changed: atmosphereMain entry');
  }
  const open = source.indexOf('{', start);
  if (open < 0) throw new Error('Atmosphere spatial layout policy changed: entry body');
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    const ch = source[i];
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return { start, end: i + 1, open };
    }
  }
  throw new Error('Atmosphere spatial layout policy changed: entry brace');
}

function transposeEntryLocals(entry) {
  const indexBefore = '(group.y * groupsPerRow + group.x) * 4u + local.y';
  if (entry.split(indexBefore).length !== 2) {
    throw new Error('Atmosphere spatial layout policy changed: ray index');
  }
  // Token swap inside the entry only: sample => local.y, ray => local.x.
  let body = entry
    .replaceAll('local.x', '\0X')
    .replaceAll('local.y', 'local.x')
    .replaceAll('\0X', 'local.y');
  body = replaceOne(body, '(group.y * groupsPerRow + group.x) * 4u + local.x',
    `(group.y * groupsPerRow + group.x) * ${RAYS}u + local.x`);
  if (body.includes('local.y * 12u + local.x') || body.includes('* 4u +')) {
    throw new Error('Atmosphere spatial layout policy changed: entry transpose');
  }
  if (!body.includes('local.x * 12u + local.y') || !body.includes(`* ${RAYS}u + local.x`)) {
    throw new Error('Atmosphere spatial layout policy changed: entry lookup');
  }
  return body;
}

/**
 * Pure fail-closed transform of createAtmosphereCooperativeCompositePassWGSL output.
 * Widens shared arrays to 16 rays, swaps sample/ray locals in atmosphereMain only,
 * and retargets groupWidth / compositor ray-slot lookup to 16.
 */
export function transformAtmosphereSpatialLayout(source) {
  if (typeof source !== 'string') throw new TypeError('Atmosphere composite module required');
  if (source.includes('array<vec2f, 16>') && /@workgroup_size\(\s*16\s*,\s*16\s*,\s*1\s*\)/.test(source)) {
    throw new Error('Atmosphere spatial layout already transformed');
  }

  let next = source;
  next = replaceOne(next, 'var<workgroup> atmospherePaths: array<vec2f, 4>;',
    `var<workgroup> atmospherePaths: array<vec2f, ${RAYS}>;`);
  next = replaceOne(next, 'var<workgroup> atmosphereSamples: array<AtmosphereSampleOptics, 48>;',
    `var<workgroup> atmosphereSamples: array<AtmosphereSampleOptics, ${12 * RAYS}>;`);
  next = replaceOne(next, 'var<workgroup> atmosphereBodyHits: array<f32, 4>;',
    `var<workgroup> atmosphereBodyHits: array<f32, ${RAYS}>;`);
  next = replaceOne(next, 'var<workgroup> atmosphereSunDepths: array<f32, 4>;',
    `var<workgroup> atmosphereSunDepths: array<f32, ${RAYS}>;`);

  const attr = workgroupAttribute(next);
  next = replaceOne(next, attr, '@compute @workgroup_size(16, 16, 1)');

  next = replaceOne(next,
    'return max(1u, (u32(uResolution().x) + 3u) / 4u);',
    `return max(1u, (u32(uResolution().x) + ${RAYS - 1}u) / ${RAYS}u);`);
  next = replaceOne(next, 'atmosphereBodyHits[index % 4u]',
    `atmosphereBodyHits[index % ${RAYS}u]`);
  next = replaceOne(next, 'atmosphereSunDepths[index % 4u]',
    `atmosphereSunDepths[index % ${RAYS}u]`);

  const range = entryRange(next);
  const entry = next.slice(range.start, range.end);
  const transposed = transposeEntryLocals(entry);
  next = next.slice(0, range.start) + transposed + next.slice(range.end);

  // Stale/malformed leftovers from a partial or non-composite module.
  if (next.includes('atmospherePaths: array<vec2f, 4>')
    || next.includes('atmosphereSamples: array<AtmosphereSampleOptics, 48>')
    || next.includes('atmosphereBodyHits[index % 4u]')
    || next.includes('atmosphereSunDepths[index % 4u]')
    || /@workgroup_size\(\s*16\s*,\s*4\s*,\s*1\s*\)/.test(next)) {
    throw new Error('Atmosphere spatial layout policy changed: residual 4-ray layout');
  }
  return next;
}

/** Same shape as getAtmosphereCooperativeDispatch, fixed at 16 rays per group. */
export function getAtmosphereSpatialDispatch(width, height, maxGroups = 65535) {
  if (![width, height, maxGroups].every(value => Number.isSafeInteger(value) && value > 0)) {
    throw new RangeError('Positive integer atmosphere dimensions/device limit required');
  }
  const queryCount = width * height;
  if (!Number.isSafeInteger(queryCount) || queryCount > 0xffffffff) {
    throw new RangeError('Atmosphere query index overflow');
  }
  const groupsX = Math.ceil(width / RAYS);
  const groupsY = Math.ceil(Math.ceil(queryCount / RAYS) / groupsX);
  if (groupsX > maxGroups || groupsY > maxGroups) {
    throw new RangeError('Atmosphere dispatch exceeds device group limit');
  }
  return Object.freeze({ groupsX, groupsY, groupsZ: 1, queryCount });
}
