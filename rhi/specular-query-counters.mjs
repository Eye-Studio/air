// Diagnostic-only frame217 source transform. No production factory imports this.
const MARKER = 0x41515259;
const MAX_PIXELS = 2 ** 21; // Keeps all possible u32 channel totals exactly representable.
export const SPECULAR_QUERY_CHANNELS = Object.freeze([
  'bodyQueryCalls', 'globalDistanceCalls', 'pointHeightSamples',
  'coarseHeightSamples', 'globalMarchIterations', 'localObbQueries', 'orbitalQueries',
]);
export const SPECULAR_RETRY_CHANNELS = Object.freeze([
  ...SPECULAR_QUERY_CHANNELS.slice(0, 6), 'overrelaxRejectedIterations',
]);
const ENTRY = '@compute @workgroup_size(8, 8)\nfn specularMain(@builtin(global_invocation_id) gid: vec3u) {';
const HELPER = 'fn airQueryOriginalMain(gid: vec3u) {';
const LOOP = 'for (var i = 0; i < stepLimit; i = i + 1) {';
const RETRY = `if (!retryConservative && GLOBAL_RELIEF_OVERRELAX > 1.0
      && (f * fNext <= 0.0 || abs(f) + abs(fNext) <= rate * (tNext - t) * 1.00001)) {
      retryConservative = true;
      continue;
    }`;

function extent(width, height) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height)
      || width < 1 || height < 1 || width * height > MAX_PIXELS) {
    throw RangeError(`Query counter extent must contain 1..${MAX_PIXELS} pixels`);
  }
  return width * height;
}

// Noncryptographic accidental-drift pin, not source authentication. Independent
// tests also pin the original capture's SHA256. Exact whitespace is intentional.
function fnv1a32(source) {
  let hash = 2166136261;
  for (let i = 0; i < source.length; i++) hash = Math.imul(hash ^ source.charCodeAt(i), 16777619) >>> 0;
  return hash;
}

function functionStart(source, name) {
  const pattern = new RegExp(`\\bfn ${name}\\([^{}]*\\)\\s*(?:->\\s*[^{}]+)?\\{`, 'g');
  const matches = [...source.matchAll(pattern)];
  if (matches.length !== 1) throw Error(`Captured function shape drift: ${name}`);
  return matches[0].index + matches[0][0].length;
}

/** Original frame217 Expand only. Caller owns group3/binding0 (32 bytes/pixel),
 * clearing before EVERY run and full post-pass readback. Dispatch remains 8x8x1.
 * Counts are entries/iterations, including rejected calls, not hits or timings.
 * Float expressions, original call order, and helper early returns are retained.
 */
export function instrumentSpecularQueries(source, { width, height, profile } = {}) {
  extent(width, height);
  if (profile !== undefined && profile !== 'march-retry') throw RangeError('Unknown query counter profile');
  const channels = profile === 'march-retry' ? SPECULAR_RETRY_CHANNELS : SPECULAR_QUERY_CHANNELS;
  if (typeof source !== 'string') throw TypeError('Captured Expand source must be a string');
  if (/@group\s*\(\s*3\s*\)/.test(source) || /\bairQuery\w*/.test(source)) {
    throw Error('Existing group3 or query counter transform');
  }
  if (source.length !== 109764 || fnv1a32(source) !== 2274957735
      || source.split(ENTRY).length !== 2 || source.match(/@compute\b/g)?.length !== 1
      || source.match(/\bfn specularMain\b/g)?.length !== 1) {
    throw Error('Original frame217 Specular Expand source drift');
  }
  const insertions = [];
  const entry = (name, channel) => insertions.push({ at: functionStart(source, name), channel });
  entry('intersectGravityBodyHit', 0);
  entry('intersectGlobalReliefDistance', 1);
  entry('pointHeightSample', 2);
  entry('globalReliefCoarseHeight', 3);
  const rootStart = functionStart(source, 'intersectGlobalReliefDistance');
  const rootEnd = source.indexOf('\nfn intersectGlobalRelief(', rootStart);
  const root = source.slice(rootStart, rootEnd);
  if (rootEnd < 0 || root.split(LOOP).length !== 2) throw Error('Global march loop shape drift');
  insertions.push({ at: rootStart + root.indexOf(LOOP) + LOOP.length, channel: 4 });
  entry('intersectBox', 5);
  if (profile === 'march-retry') {
    if (root.split(RETRY).length !== 2) throw Error('Global march retry certification shape drift');
    insertions.push({ at: rootStart + root.indexOf(RETRY) + RETRY.indexOf('\n      retryConservative'), channel: 6 });
  } else {
    // Tube delegates to Torus: counting both would double-count one query.
    entry('intersectOrbitalTorus', 6);
    entry('intersectOrbitalHoops', 6);
  }
  let code = source;
  for (const { at, channel } of insertions.sort((a, b) => b.at - a.at)) {
    code = code.slice(0, at) + `\n  airQueryIncrement(${channel}u);` + code.slice(at);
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
  // All original early returns occur inside the helper. Only padded/out-of-target
  // lanes skip the record. Scratch recordIndex is tile-local, NOT the output index.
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
  return { code: declarations + code + wrapper, wordsPerPixel: 8, channels: [...channels] };
}

/** Little-endian full-target records. Throws on incomplete coverage or saturation.
 * Fixed-size channel summaries only; never returns raw bytes or per-pixel rows.
 * Histogram bin0 is zero; bin1..32 contains floor(log2(value))+1.
 */
export function summarizeSpecularQueries(bytes, width, height, channels) {
  const pixelCount = extent(width, height);
  if (!(bytes instanceof Uint8Array) || bytes.byteLength !== pixelCount * 32) {
    throw RangeError('Query counter byte extent mismatch (full 32-byte records required)');
  }
  if (!Array.isArray(channels) || channels.length !== 7
      || channels.some(name => typeof name !== 'string' || !name.length || name.length > 64)
      || new Set(channels).size !== 7) throw TypeError('Seven unique bounded channel names required');
  const summaries = channels.map(name => ({ name, total: 0, nonzero: 0, max: 0, log2Histogram: Array(33).fill(0) }));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let missing = 0, saturated = 0;
  const missingExamples = [], saturatedExamples = [];
  for (let pixel = 0; pixel < pixelCount; pixel++) {
    if (view.getUint32(pixel * 32, true) !== MARKER) {
      missing++;
      if (missingExamples.length < 8) missingExamples.push(pixel);
    }
    for (let channel = 0; channel < 7; channel++) {
      const value = view.getUint32(pixel * 32 + 4 + channel * 4, true);
      if (value === 0xffffffff) {
        saturated++;
        if (saturatedExamples.length < 8) saturatedExamples.push([pixel, channel]);
      }
      const summary = summaries[channel];
      summary.total += value;
      summary.nonzero += Number(value !== 0);
      summary.max = Math.max(summary.max, value);
      summary.log2Histogram[value === 0 ? 0 : 32 - Math.clz32(value)]++;
    }
  }
  if (missing) {
    const error = Error(`Query counter coverage: ${missing}/${pixelCount} missing/wrong completion markers; first pixels ${missingExamples.join(',')}`);
    error.code = 'AIR_QUERY_COUNTER_COVERAGE';
    throw error;
  }
  if (saturated) {
    const error = Error(`Query counter saturation: ${saturated} counters; first pixel/channel pairs ${JSON.stringify(saturatedExamples)}`);
    error.code = 'AIR_QUERY_COUNTER_SATURATION';
    throw error;
  }
  return { width, height, pixelCount, wordsPerPixel: 8, channels: summaries };
}
