import { createPlanetMeshAggregateWGSL } from './planet-mesh-aggregate.mjs';

function definition(source, name) {
  const marker = 'fn ' + name + '(';
  const start = source.indexOf(marker), open = source.indexOf('{', start);
  if (start < 0 || open < start || source.indexOf(marker, start + marker.length) >= 0) {
    throw Error('Planet body adapter definition: ' + name);
  }
  let depth = 1, end = open + 1;
  while (depth && end < source.length) {
    if (source[end] === '{') depth++;
    if (source[end] === '}') depth--;
    end++;
  }
  if (depth) throw Error('Planet body adapter braces: ' + name);
  return source.slice(start, end);
}

function once(source, before, after) {
  if (source.split(before).length !== 2) throw Error('Planet body adapter anchor: ' + before);
  return source.replace(before, after);
}

/** QA-only source capability. Retain canonical fallback for unavailable data,
 * self-hit gates and masked nearest hits; a masked hit is not a global miss.
 * This certifies neither mesh/source error nor the generation being displayed.
 */
export function createPlanetMeshBodyAdapterWGSL(source, characterWGSL, { exclusive = false } = {}) {
  if(typeof exclusive!=='boolean')throw TypeError('Planet body exclusive capability');
  if (typeof source !== 'string') throw TypeError('Planet body adapter source');
  const capacity = [...source.matchAll(/const TERRAIN_STORAGE_FLOATS: u32 = (\d+)u;/g)];
  if (capacity.length !== 1) throw Error('Planet body adapter terrain capacity');
  const aggregate = createPlanetMeshAggregateWGSL(characterWGSL, { terrainFloats: Number(capacity[0][1]), maskBody:exclusive });
  const query = definition(aggregate, 'planetMeshAggregateQuery');
  const endValidation = query.indexOf('  return planetMeshTopQuery(');
  if (endValidation < 0) throw Error('Planet body adapter admission anchor');
  // Derive admission from the exact query guards, not a second header schema.
  const admission = query.slice(0, endValidation)
    .replace(/^fn planetMeshAggregateQuery\([^\n]+\{/, 'fn planetMeshBodyHeaderValid(header: i32) -> bool {')
    .replace('  let miss = PlanetMeshSceneHit(vec4f(-1.0,0.0,0.0,-1.0),-1);\n', '')
    .replaceAll('return miss;', 'return false;') + '  return true;\n}\n';
  if (admission.includes('miss') || !admission.startsWith('fn planetMeshBodyHeaderValid(')) {
    throw Error('Planet body adapter admission projection');
  }
  const normal = `
fn planetMeshBodyNormal(header: i32, hit: PlanetMeshSceneHit) -> vec3f {
  let descriptorBase = i32(terrainPatch[header+6]);
  let geometryBase = i32(terrainPatch[header+7]);
  let descriptor = descriptorBase + hit.chunk*8;
  let tri = geometryBase + i32(terrainPatch[descriptor+4]) + i32(hit.surface.w)*16;
  let a = vec3f(terrainPatch[tri],terrainPatch[tri+1],terrainPatch[tri+2]);
  let b = vec3f(terrainPatch[tri+3],terrainPatch[tri+4],terrainPatch[tri+5]);
  let c = vec3f(terrainPatch[tri+6],terrainPatch[tri+7],terrainPatch[tri+8]);
  return normalize(cross(b-a,c-a));
}
`;
  let result = source;
  const names = ['intersectGravityBodyHit'];
  if (source.includes('fn intersectGravityBodyDistanceHit(')) names.push('intersectGravityBodyDistanceHit');
  for (const name of names) {
    const original = definition(source, name);
    const canonicalName = name === 'intersectGravityBodyHit' ? 'planetMeshCanonicalBodyHit' : 'planetMeshCanonicalBodyDistanceHit';
    const canonical = once(original, 'fn ' + name + '(', 'fn ' + canonicalName + '(');
    const guard = '  if (uGravityBodyRadius() < 0.5) { return out; }';
    const guardEnd = original.indexOf(guard) + guard.length;
    const tailStart = original.indexOf('  let terrainMinT = terrainExplicitRayMinT(ro);');
    if (guardEnd < guard.length || tailStart < guardEnd) throw Error('Planet body adapter body anchors');
    let tail = original.slice(tailStart);
    const isGlobal = tail.includes('var isTerrain = select(0.0, 1.0, usesGlobalRelief);');
    tail = once(tail, isGlobal ? 'var isTerrain = select(0.0, 1.0, usesGlobalRelief);' : 'var isTerrain = 0.0;', 'var isTerrain = 1.0;');
    tail = once(tail, isGlobal ? 'var n = globalNormal;' : 'var n = vec3f(0.0);', 'var n = meshNormal;');
    let wrapper = original.slice(0, guardEnd) + `
  let header = i32(u.prevCamUp.w);
  if (!planetMeshBodyHeaderValid(header)) { return ${canonicalName}(ro, rd); }
  let mesh = planetMeshAggregateQuery(ro-uCamPos(), rd, 1.0e12, header, false);
  // Preserve the body's 10 mm admission and positive-footprint ownership.
  // A rejected first crossing can hide another crossing; use the reference.
  if (mesh.surface.x > 0.0 && (mesh.surface.x <= 0.01
      || gravityBodySphereRootMasked(ro, rd, mesh.surface.x))) {
    return ${canonicalName}(ro, rd);
  }
  let sphereT = mesh.surface.x;
  var meshNormal = vec3f(0.0);
${name === 'intersectGravityBodyHit' ? '  if (sphereT > 0.01) { meshNormal = planetMeshBodyNormal(header, mesh); }' : ''}
` + tail;
    if(exclusive){
      wrapper=once(wrapper,'planetMeshAggregateQuery(ro-uCamPos(), rd, 1.0e12, header, false)',
        'planetMeshTopQuery(ro-uCamPos(), rd, 1.0e12, i32(terrainPatch[header+3]), i32(terrainPatch[header+3])*8, header, ro, false)');
      // The exact full guard immediately above has admitted this read-only
      // header already. Do not inline the same guard again through the wrapper.
      wrapper=once(wrapper,`if (!planetMeshBodyHeaderValid(header)) { return ${canonicalName}(ro, rd); }`,
        'if (!planetMeshBodyHeaderValid(header)) { return out; }');
      const fallbackStart=wrapper.indexOf('  // Preserve the body\'s 10 mm admission');
      const fallbackEnd=wrapper.indexOf('  let sphereT = mesh.surface.x;',fallbackStart);
      if(fallbackStart<0||fallbackEnd<fallbackStart)throw Error('Planet body exclusive fallback anchor');
      wrapper=wrapper.slice(0,fallbackStart)+wrapper.slice(fallbackEnd);
    }
    result = once(result, original, exclusive ? wrapper : canonical + '\n\n' + wrapper);
  }
  return aggregate + '\n' + admission + normal + '\n' + result;
}

const registration = Object.freeze({ createPlanetMeshBodyAdapterWGSL });
export function registerPlanetMeshBodyAdapter(target) {
  if (!target || typeof target !== 'object') throw TypeError('Planet body adapter registration target');
  if (target.EnginePlanetMeshBodyAdapter && target.EnginePlanetMeshBodyAdapter !== registration) {
    throw Error('Conflicting planet body adapter registration');
  }
  target.EnginePlanetMeshBodyAdapter = registration;
  return registration;
}
