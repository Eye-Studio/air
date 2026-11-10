const marker = '// pointLocalStatistics:v1-exact-4x4\n';

/** Candidate only: identical local statistics from an owned GPU trailer.
 * Original logical packets, bounds/ray steps and bindings remain unchanged.
 */
export function usePointLocalStatistics(source, functionRange) {
  if (typeof source !== 'string' || typeof functionRange !== 'function' || source.includes(marker)) {
    throw TypeError('Fresh point source and function range required');
  }
  if (!source.includes('fn globalReliefHeaderOk(')) return source;
  if (!source.includes('// pointSampleFusion:v3-single-invocation')) throw Error('Fused single-point source required');
  let result = source;
  if (result.includes('fn pointFusionLocalTrace(')) {
    const local = functionRange(result, 'pointFusionLocalTrace');
    const begin = local.text.indexOf('  let data = u32(globalRelief[d + 2u]);');
    const end = local.text.indexOf('  // Bilinear derivatives', begin);
    if (begin < 0 || end <= begin || !local.text.slice(begin, end).includes('for (var y = 0u; y < 4u; y++)')) {
      throw Error('Canonical point statistics block changed');
    }
    const lookup = `  let data = u32(globalRelief[d + 2u]);
  let header = data + size.x * size.y;
  let at = header + 8u + (first.y * (size.x - 3u) + first.x) * 6u;
  let dx = vec2f(globalRelief[at], globalRelief[at + 1u]);
  let dy = vec2f(globalRelief[at + 2u], globalRelief[at + 3u]);
  let heights = vec2f(globalRelief[at + 4u], globalRelief[at + 5u]);
`;
    result = result.slice(0, local.start) + local.text.slice(0, begin) + lookup + local.text.slice(end) + result.slice(local.end);
  }
  const header = functionRange(result, 'globalReliefHeaderOk');
  const original = header.text.replace('fn globalReliefHeaderOk()', 'fn pointStatsOriginalHeaderOk()');
  if (original === header.text) throw Error('Point header signature changed');
  const guarded = original + `
fn globalReliefHeaderOk() -> bool {
  if (!pointStatsOriginalHeaderOk()) { return false; }
  let d = u32(globalRelief[15]);
  let w = u32(globalRelief[d + 11u]);
  let h = u32(globalRelief[d + 15u]);
  if (w < 4u || h < 4u) { return false; }
  let end = u32(globalRelief[d + 2u]) + w * h;
  let width = w - 3u; let height = h - 3u;
  if (arrayLength(&globalRelief) < end + 8u + width * height * 6u) { return false; }
  return globalRelief[end] == 8123457.0 && globalRelief[end + 1u] == 1.0
    && globalRelief[end + 2u] == f32(end) && globalRelief[end + 3u] == f32(width)
    && globalRelief[end + 4u] == f32(height) && globalRelief[end + 5u] == 6.0
    && globalRelief[end + 6u] == f32(w) && globalRelief[end + 7u] == f32(h);
}
`;
  return marker + result.slice(0, header.start) + guarded + result.slice(header.end);
}
