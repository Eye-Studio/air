// Private numeric candidate; not bit-exact, root-equivalent or default admission.
export function installSmallAnglePointProjection(source, functionRange) {
  if (typeof source !== 'string' || typeof functionRange !== 'function'
    || source.includes('pointProjectionAtan2')) throw Error('Unmodified point projection source required');
  const original = functionRange(source, 'pointHeightCoordinate');
  let hash = 2166136261;
  for (const c of original.text) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619) >>> 0;
  if (hash !== 0x9f3f7bda || source.slice(original.start, original.end) !== original.text
    || (original.text.match(/\batan2\(/g) || []).length !== 2) throw Error('Canonical point projection drift');
  const helper = `fn pointProjectionAtan2(y: f32, x: f32) -> f32 {
  if (x > 0.0 && x < 1e20 && abs(y) <= x / 4096.0) {
    let q = y / x;
    if (q == 0.0) { return q; }
    let q2 = q * q;
    return q + q * q2 * (-1.0 / 3.0 + q2 / 5.0);
  }
  return atan2(y, x);
}
`;
  return source.slice(0, original.start) + helper
    + original.text.replaceAll('atan2(', 'pointProjectionAtan2(') + source.slice(original.end);
}
