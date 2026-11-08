const admitted = Object.freeze({ worldGeometry: true, primaryWater: false, orbitalGeometry: false, globalRelief: false });
const helperNames = ['intersectBoundedSecondaryGravityBodyHit', 'traceBoundedSecondaryOpaqueHit', 'traceBoundedSecondarySceneHit'];

const replaceOnce = (source, before, after) => {
  if (source.split(before).length !== 2) throw Error(`Bounded secondary source anchor changed: ${before}`);
  return source.replace(before, after);
};

/** Rejected performance experiment, never a default or supported render feature.
 * functionRange is the canonical selector's functionRange(source, name).
 * The domain is initially spherical world, dry, non-orbital, no global relief.
 * Runtime water winner logic is nevertheless preserved verbatim in the clone.
 * Custom probe entries may call traceBoundedSecondarySceneHit(ro, rd, 0.0).
 */
export function createBoundedSecondaryTerrainWGSL({ canonical, selectStageModuleSource, functionRange,
  capabilities, entryPoint = 'indirectMain' } = {}) {
  if (typeof canonical !== 'string' || !canonical.trim() || typeof selectStageModuleSource !== 'function'
    || typeof functionRange !== 'function' || typeof entryPoint !== 'string' || !/^[A-Za-z_]\w*$/.test(entryPoint)) {
    throw TypeError('Bounded secondary canonical source, selector, functionRange and entry point required');
  }
  if (!capabilities || typeof capabilities !== 'object' || Array.isArray(capabilities)
    || Reflect.ownKeys(capabilities).some(key => !Object.hasOwn(admitted, key))
    || Object.entries(admitted).some(([key, value]) => !Object.hasOwn(capabilities, key) || capabilities[key] !== value)) {
    throw Error('Bounded secondary requires explicit dry spherical non-orbital/no-global-relief capabilities');
  }
  if (helperNames.some(name => new RegExp('\\b(?:fn|struct|alias|let|const|override|var(?:<[^>]+>)?)\\s+' + name + '\\b').test(canonical))) {
    throw Error('Bounded secondary reserved helper name already present');
  }
  const get = name => {
    const text = functionRange(canonical, name)?.text;
    if (typeof text !== 'string' || canonical.split(text).length !== 2
      || !text.startsWith(`fn ${name}(`)) throw Error(`Unexpected canonical function: ${name}`);
    return text;
  };
  if (get('uGravityBodyRadius') !== 'fn uGravityBodyRadius() -> f32 { return u.characterParams.y; }') {
    throw Error('Bounded secondary requires spherical world source');
  }
  const body = get('intersectGravityBodyHit'), opaque = get('traceOpaqueSceneResult');
  const scene = get('traceSceneResult'), path = get('pathIndirect');
  if (/\b(?:globalRelief\w*|intersectGlobalRelief\w*)\b/.test(body)
    || /\b(?:intersectOrbital\w*|orbital\w*)\s*\(/.test(opaque)) {
    throw Error('Unsupported bounded secondary orbital/global-relief source');
  }
  let boundedBody = replaceOnce(body,
    'fn intersectGravityBodyHit(ro: vec3f, rd: vec3f) -> GravityBodyHit {',
    'fn intersectBoundedSecondaryGravityBodyHit(ro: vec3f, rd: vec3f, maxDistance: f32) -> GravityBodyHit {');
  for (const root of ['x', 'y']) {
    boundedBody = replaceOnce(boundedBody,
      `range.${root} > 0.01 && !gravityBodySphereRootMasked(ro, rd, range.${root})`,
      `range.${root} > 0.01 && range.${root} <= maxDistance && !gravityBodySphereRootMasked(ro, rd, range.${root})`);
  }
  boundedBody = replaceOnce(boundedBody,
    'let terrain = intersectTerrainPatch(ro, rd, terrainMinT, 1.0e12);',
    'let terrain = intersectTerrainPatch(ro, rd, terrainMinT, min(maxDistance, 1.0e12));');
  let boundedOpaque = replaceOnce(opaque,
    'fn traceOpaqueSceneResult(ro: vec3f, rd: vec3f, skipRing: f32) -> SceneTraceResult {',
    'fn traceBoundedSecondaryOpaqueHit(ro: vec3f, rd: vec3f, skipRing: f32) -> Hit {');
  boundedOpaque = replaceOnce(boundedOpaque, '  let bodyHit = intersectGravityBodyHit(ro, rd);',
    `  var bodyHit: GravityBodyHit;
  if (hit.t > 0.0) {
    bodyHit = intersectBoundedSecondaryGravityBodyHit(ro, rd, hit.t);
  } else {
    bodyHit = intersectGravityBodyHit(ro, rd);
  }`);
  boundedOpaque = replaceOnce(boundedOpaque, 'return SceneTraceResult(hit, tBody);', 'return hit;');
  let boundedScene = replaceOnce(scene,
    'fn traceSceneResult(ro: vec3f, rd: vec3f, skipRing: f32) -> SceneTraceResult {',
    'fn traceBoundedSecondarySceneHit(ro: vec3f, rd: vec3f, skipRing: f32) -> Hit {');
  boundedScene = replaceOnce(boundedScene,
    '  let opaque = traceOpaqueSceneResult(ro, rd, skipRing);\n  var hit = opaque.hit;',
    '  var hit = traceBoundedSecondaryOpaqueHit(ro, rd, skipRing);');
  boundedScene = replaceOnce(boundedScene, 'return SceneTraceResult(hit, opaque.bodyDistance);', 'return hit;');
  const boundedPath = replaceOnce(path, 'let h = traceScene(sampleRo, sampleDir);',
    'let h = traceBoundedSecondarySceneHit(sampleRo, sampleDir, 0.0);');
  const assembled = replaceOnce(canonical, path, boundedPath)
    + '\n' + boundedBody + '\n' + boundedOpaque + '\n' + boundedScene + '\n';
  const selected = selectStageModuleSource(assembled, entryPoint);
  if (typeof selected !== 'string' || !new RegExp('\\bfn\\s+' + entryPoint + '\\s*\\(').test(selected)) {
    throw Error('Bounded secondary selector returned no requested entry');
  }
  return selected;
}
