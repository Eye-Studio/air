// Tools-only candidate; no default installation or host/ABI changes.
const FILE = 'specular-expand.wgsl';
const PINS = Object.freeze({
  traceOpaqueSceneResult: 0x0c32a4b6,
  intersectOrbitalTorus: 0xdc3aeeac,
  orbitalIntervalHit: 0x54778fc2,
  orbitalCylinderRange: 0x95b5a2cf,
  intersectOrbitalHoops: 0x3607fc23,
  intersectOrbitalRib: 0xd9da4100,
  orbitalLocalPoint: 0xd0d2677c,
  orbitalLocalDirection: 0xa15f2126,
  orbitalRingTubeRadius: 0x4d633ade,
});
const GUARD = 'if (skipRing < 0.5 && uGravityBodyRadius() > 0.5) {';
export const ORBITAL_NEAREST_SLAB_WGSL = `
fn orbitalNearestSlabExcluded(ro: vec3f, rd: vec3f, knownT: f32) -> bool {
  if (!(knownT > 0.0 && knownT <= 1.0e6)) { return false; }
  let o = orbitalLocalPoint(ro);
  let d = orbitalLocalDirection(rd);
  let radius = orbitalRingTubeRadius();
  if (!(abs(o.y) <= 1.0e9 && abs(d.y) <= 1.0e4
      && radius > 0.0 && radius < 3.402823e38)) { return false; }
  let reach = abs(d.y) * knownT;
  let margin = 1.0 + 16.0 * 1.1920928955078125e-7
    * max(max(abs(o.y), abs(reach) + radius), 1.0);
  return abs(o.y) > radius + reach + margin;
}
`;

/** Slab-only whole-call rejection. Never change the canonical root brackets.
 * Tube slab endpoints have no explicit expansion; padded cylinder intervals
 * are intersected with that slab. Rib rotations are XZ-only (Y radius=125m).
 * The 1m + 16 epsilon margin is a diagnostic allowance, NOT a portable f32 proof.
 */
export function applyOrbitalNearestSlabSource(source, functionRange) {
  if (typeof source !== 'string' || typeof functionRange !== 'function'
      || source.includes('orbitalNearestSlab')) throw Error('Unmodified orbital source required');
  let target;
  for (const [name, expected] of Object.entries(PINS)) {
    const r = functionRange(source, name);
    const token = `fn ${name}(`;
    if (!r || !Number.isInteger(r.start) || !Number.isInteger(r.end)
        || r.start < 0 || r.end <= r.start || r.end > source.length
        || source.slice(r.start, r.end) !== r.text || !r.text.startsWith(token)
        || source.indexOf(token) !== r.start || source.indexOf(token, r.start + 1) !== -1) {
      throw Error('Orbital range drift: ' + name);
    }
    let hash = 2166136261;
    for (const c of r.text) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619) >>> 0;
    if (hash !== expected) throw Error('Orbital source drift: ' + name);
    if (name === 'traceOpaqueSceneResult') target = r;
  }
  if (target.text.split(GUARD).length !== 2) throw Error('Orbital guard drift');
  const text = target.text.replace(GUARD,
    'if (skipRing < 0.5 && uGravityBodyRadius() > 0.5 && !orbitalNearestSlabExcluded(ro, rd, hit.t)) {');
  return ORBITAL_NEAREST_SLAB_WGSL + source.slice(0, target.start) + text + source.slice(target.end);
}

export function applyOrbitalNearestSlabGraph(graph, functionRange) {
  if (graph?.manifest?.entryPoint !== 'specularMain' || typeof graph?.files?.[FILE] !== 'string') {
    throw TypeError('SpecularExpand graph required');
  }
  return { ...graph, files: { ...graph.files,
    [FILE]: applyOrbitalNearestSlabSource(graph.files[FILE], functionRange) } };
}
