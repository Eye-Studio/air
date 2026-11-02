function definition(source, name) {
  const marker = 'fn ' + name + '(';
  const start = source.indexOf(marker), open = source.indexOf('{', start);
  if (start < 0 || open < start || source.indexOf(marker, start + marker.length) >= 0)
    throw Error('Primary planet seed definition: ' + name);
  let depth = 1, end = open + 1;
  while (depth && end < source.length) {
    if (source[end] === '{') depth++;
    if (source[end] === '}') depth--;
    end++;
  }
  if (depth) throw Error('Primary planet seed braces: ' + name);
  return source.slice(start, end);
}

function once(source, before, after) {
  if (source.split(before).length !== 2) throw Error('Primary planet seed anchor: ' + before);
  return source.replace(before, after);
}

/** Trace-only consumer. The host must admit source/view/projection/jitter and
 * encode the complete raster cover before dispatch. Unknown pixels always use
 * the canonical body query. No secondary ray or raster-normal authority. */
export function createPrimaryPlanetSeedWGSL(source) {
  if (typeof source !== 'string') throw TypeError('Primary planet seed source');
  const names = ['primaryPlanetSeedTexture', 'primaryPlanetSeedBodyHit', 'tracePrimaryOpaqueSceneResult', 'tracePrimarySceneResult'];
  if (!source.includes('fn globalReliefNormal(')) throw Error('Primary planet seed capability/layout');
  if (names.some(name => new RegExp('\\b' + name + '\\b').test(source)))
    throw Error('Primary planet seed capability/layout name collision');
  // The canonical trace owns only literal groups 0/1. Reserve the whole new
  // group, rather than accepting equivalent attribute spellings or expressions.
  for (const match of source.matchAll(/@group\s*\(([^)]*)\)/g)) {
    if (!/^\s*[01](?:u|i)?\s*$/.test(match[1])) throw Error('Primary planet seed capability/layout');
  }
  const body = definition(source, 'intersectGravityBodyHit');
  const tailStart = body.indexOf('  let terrainMinT = terrainExplicitRayMinT(ro);');
  if (tailStart < 0 || !body.includes('var isTerrain = select(0.0, 1.0, usesGlobalRelief);')
      || !body.includes('var n = globalNormal;')) throw Error('Primary planet seed canonical body tail');
  // Keep the exact canonical local-terrain competition and normal selection.
  const seedBody = `
@group(2) @binding(0) var primaryPlanetSeedTexture: texture_2d<f32>;

fn primaryPlanetSeedBodyHit(ro: vec3f, rd: vec3f, pixel: vec2i) -> GravityBodyHit {
  let dims = textureDimensions(primaryPlanetSeedTexture);
  if (!globalReliefEnabled() || uGravityBodyRadius() < 1.0
      || any(pixel < vec2i(0)) || any(vec2u(pixel) >= dims)
      || any(dims != textureDimensions(gbufHit0))) {
    return intersectGravityBodyHit(ro, rd);
  }
  let seed = textureLoad(primaryPlanetSeedTexture, pixel, 0);
  // Positive finite distance only. Missing coverage is UNKNOWN, never sky.
  if (!(seed.w > 0.01 && seed.w <= 1.0e12 && all(abs(seed.xyz) < vec3f(1.0e30)))) {
    return intersectGravityBodyHit(ro, rd);
  }
  if (gravityBodySphereRootMasked(ro, rd, seed.w)) {
    return intersectGravityBodyHit(ro, rd);
  }
  var out: GravityBodyHit;
  let sphereT = seed.w;
  let usesGlobalRelief = true;
  let globalNormal = globalReliefNormal(ro + rd * sphereT);
${body.slice(tailStart)}
`;
  const opaque = once(once(definition(source, 'traceOpaqueSceneResult'),
    'fn traceOpaqueSceneResult(ro: vec3f, rd: vec3f, skipRing: f32)',
    'fn tracePrimaryOpaqueSceneResult(ro: vec3f, rd: vec3f, skipRing: f32, seededBody: GravityBodyHit)'),
  'let bodyHit = intersectGravityBodyHit(ro, rd);', 'let bodyHit = seededBody;');
  const scene = once(once(definition(source, 'traceSceneResult'),
    'fn traceSceneResult(ro: vec3f, rd: vec3f, skipRing: f32)',
    'fn tracePrimarySceneResult(ro: vec3f, rd: vec3f, skipRing: f32, seededBody: GravityBodyHit)'),
  'traceOpaqueSceneResult(ro, rd, skipRing)', 'tracePrimaryOpaqueSceneResult(ro, rd, skipRing, seededBody)');
  const entry = definition(source, 'traceMain');
  const updated = once(entry, 'let hit = traceScene(camPos, rd);',
    'let hit = tracePrimarySceneResult(camPos, rd, 0.0, primaryPlanetSeedBodyHit(camPos, rd, pixel)).hit;');
  return once(source, entry, updated) + '\n' + seedBody + '\n' + opaque + '\n' + scene;
}

const registration = Object.freeze({ createPrimaryPlanetSeedWGSL });
export function registerPrimaryPlanetSeed(target) {
  if (!target || typeof target !== 'object') throw TypeError('Primary planet seed registration target');
  if (target.EnginePrimaryPlanetSeed && target.EnginePrimaryPlanetSeed !== registration)
    throw Error('Conflicting primary planet seed registration');
  target.EnginePrimaryPlanetSeed = registration;
  return registration;
}
