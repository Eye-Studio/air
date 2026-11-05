// Tools-only instrumentation of the archived star-hash Solar control source.
const MAX_PIXELS = 2 ** 21;
export const SOLAR_QUERY_CHANNELS = Object.freeze([
  'skyCalls', 'bodyBlockedSkyCalls', 'starFieldCalls', 'atmosphereSegments',
  'opticalSunQueries', 'globalMarchIterations', 'pointHeightSamples',
]);
const ENTRY = '@compute @workgroup_size(8, 8)\nfn specularMain(@builtin(global_invocation_id) gid: vec3u) {';
const HELPER = 'fn airQueryOriginalMain(gid: vec3u) {';
const VISIBLE = '  let skyVisible = select(1.0, 0.0, bodyBlockRay > 0.0);';
const LOOP = 'for (var i = 0; i < stepLimit; i = i + 1) {';

function fnv1a32(source) {
  let hash = 2166136261;
  for (let i = 0; i < source.length; i++) hash = Math.imul(hash ^ source.charCodeAt(i), 16777619) >>> 0;
  return hash;
}

function functionStart(source, name) {
  const pattern = new RegExp(`\\bfn ${name}\\([^{}]*\\)\\s*(?:->\\s*[^{}]+)?\\{`, 'g');
  const matches = [...source.matchAll(pattern)];
  if (matches.length !== 1) throw Error(`Captured Solar function shape drift: ${name}`);
  return matches[0].index + matches[0][0].length;
}

/** Accepts ONLY records.json.plan.skyOriginalSource, not current production WGSL.
 * Caller owns group3/binding0, clears all 32-byte records before EVERY run, and
 * reads the full target after the tile schedule. Entries include rejected calls;
 * these are frequencies, not timings. Existing summary/coverage logic is shared.
 */
export function instrumentSolarQueries(source, { width, height } = {}) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height)
      || width < 1 || height < 1 || width * height > MAX_PIXELS) {
    throw RangeError(`Solar query counter extent must contain 1..${MAX_PIXELS} pixels`);
  }
  if (typeof source !== 'string') throw TypeError('Archived Solar source must be a string');
  if (/@group\s*\(\s*3\s*\)/.test(source) || /\bairQuery\w*/.test(source)) {
    throw Error('Existing group3 or query counter transform');
  }
  // Accidental-drift pin only; tests independently pin the archive's full SHA256.
  if (source.length !== 92410 || fnv1a32(source) !== 3362264155
      || source.split(ENTRY).length !== 2 || source.match(/@compute\b/g)?.length !== 1
      || source.match(/\bfn specularMain\b/g)?.length !== 1) {
    throw Error('Original archived Specular Solar source drift');
  }
  const insertions = [];
  for (const [name, channel] of [
    ['getSkyColorInternal', 0], ['getStarField', 2], ['integrateAtmosphereSegment', 3],
    ['opticalDepthToSun', 4], ['pointHeightSample', 6],
  ]) insertions.push({ at: functionStart(source, name), text: `\n  airQueryIncrement(${channel}u);` });
  const skyStart = functionStart(source, 'getSkyColorInternal');
  const skyEnd = source.indexOf('\nfn getSkyColor(', skyStart);
  const sky = source.slice(skyStart, skyEnd);
  if (skyEnd < 0 || sky.split(VISIBLE).length !== 2) throw Error('Solar sky visibility shape drift');
  insertions.push({ at: skyStart + sky.indexOf(VISIBLE) + VISIBLE.length,
    text: '\n  if (skyVisible == 0.0) { airQueryIncrement(1u); }' });
  const rootStart = functionStart(source, 'intersectGlobalReliefDistance');
  const rootEnd = source.indexOf('\nfn intersectSphere(', rootStart);
  const root = source.slice(rootStart, rootEnd);
  if (rootEnd < 0 || root.split(LOOP).length !== 2) throw Error('Solar global march loop shape drift');
  insertions.push({ at: rootStart + root.indexOf(LOOP) + LOOP.length, text: '\n  airQueryIncrement(5u);' });
  let code = source;
  for (const { at, text } of insertions.sort((a, b) => b.at - a.at)) {
    code = code.slice(0, at) + text + code.slice(at);
  }
  code = code.replace(ENTRY, HELPER);
  const declarations = `
struct AirQueryRecord { words: array<u32, 8>, }
@group(3) @binding(0) var<storage, read_write> airQueryRecords: array<AirQueryRecord>;
var<private> airQueryCounts: array<u32, 7>;
fn airQueryIncrement(channel: u32) {
  if (airQueryCounts[channel] != 0xffffffffu) {
    airQueryCounts[channel] += 1u;
  }
}
`;
  // Preserve all original early returns inside the helper, then mark even zero
  // paths complete. Global pixel indices must not alias tile-local scratch rows.
  const wrapper = `
@compute @workgroup_size(8, 8)
fn specularMain(@builtin(global_invocation_id) gid: vec3u) {
  airQueryCounts = array<u32, 7>(0u, 0u, 0u, 0u, 0u, 0u, 0u);
  let pixel = glassTilePixel(gid);
  let dims = textureDimensions(gbufHit0);
  if (gid.z != 0u || gid.x >= glassTile.extent.x || gid.y >= glassTile.extent.y
      || u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y
      || u32(pixel.x) >= ${width}u || u32(pixel.y) >= ${height}u) { return; }
  airQueryOriginalMain(gid);
  let index = u32(pixel.y) * ${width}u + u32(pixel.x);
  airQueryRecords[index].words = array<u32, 8>(0x41515259u,
    airQueryCounts[0], airQueryCounts[1], airQueryCounts[2], airQueryCounts[3],
    airQueryCounts[4], airQueryCounts[5], airQueryCounts[6]);
}
`;
  return { code: declarations + code + wrapper, wordsPerPixel: 8, channels: [...SOLAR_QUERY_CHANNELS] };
}
