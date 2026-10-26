// Restore only the independently GPU-tested control change for historical
// unrelated shader projection hashes. Do not repin those broad oracles.
export function restoreLineShadowControlHistory(source) {
  const compact = text => text.replace(/\s+/g, '');
  const current = compact(`visibility = sphereLineLightVisibilityAnalytic(pos, a, b);
    if (visibility > 0.0) {
      visibility = visibility * boxLineLightVisibilityAnalytic(pos, normal, a, b, physicalRadius);
    }
    if (visibility > 0.0) {
      visibility = visibility * characterLineLightVisibilityAnalytic(pos, normal, a, b);
    }`);
  const original = compact(`visibility = sphereLineLightVisibilityAnalytic(pos, a, b) * boxLineLightVisibilityAnalytic(pos, normal, a, b, physicalRadius);
    visibility = visibility * characterLineLightVisibilityAnalytic(pos, normal, a, b);`);
  const value = compact(source);
  if (value.split(current).length !== 2) throw Error('Expected exactly one corrected line visibility body');
  const gate = compact('if (allowShadows > 0.5 && u.flags0.y >= 0.5)');
  if (value.split(gate).length !== 2) throw Error('Expected exactly one corrected line shadow gate');
  return value.replace(current, original).replace(gate, compact('if (allowShadows > 0.5)'));
}
