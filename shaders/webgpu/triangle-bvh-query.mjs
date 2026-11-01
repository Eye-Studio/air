function one(source, before, after) {
  if (source.split(before).length !== 2) throw Error('Triangle query projection anchor: ' + before);
  return source.replace(before, after);
}

function definition(source, name) {
  const marker = 'fn ' + name + '(';
  const begin = source.indexOf(marker), end = source.indexOf('\n}', begin);
  if (begin < 0 || end < begin || source.indexOf(marker, begin + marker.length) >= 0) {
    throw Error('Triangle query canonical function: ' + name);
  }
  return source.slice(begin, end + 2);
}

/** Project the existing character traversal, not a second triangle algorithm.
 * Return (distance, barycentric u, barycentric v, triangle id); misses have
 * distance/id=-1. Input is the canonical createRayCharacterWGSL() output.
 * This query knows packed geometry only, not geographic coverage or masks.
 */
export function createTriangleBvhQueryWGSL(characterWGSL, {
  bufferName = 'triangleData', queryName = 'triangleMeshQuery',
} = {}) {
  if (typeof characterWGSL !== 'string') throw TypeError('Canonical triangle source required');
  const identifier = /^[a-zA-Z][a-zA-Z0-9_]*$/;
  if (![bufferName, queryName].every(value => typeof value === 'string' && identifier.test(value))
    || bufferName === queryName || bufferName === queryName + 'Triangle') {
    throw TypeError('Distinct triangle query WGSL identifiers required');
  }
  let query = definition(characterWGSL, 'characterBvhQuery');
  query = one(query, 'stopOnHit: bool) -> f32', 'stopOnHit: bool) -> vec4f');
  query = one(query, '  var found = false;', '  var bestInfo = vec4f(-1.0, 0.0, 0.0, -1.0);');
  query = one(query, 'if (stopOnHit) { return hit.x; }', 'if (stopOnHit) { return vec4f(hit.xyz, f32(tri)); }');
  query = one(query, '        found = true;', '        bestInfo = vec4f(hit.xyz, f32(tri));');
  query = one(query, '  return select(-1.0, best, found);', '  return bestInfo;');
  const triangle = definition(characterWGSL, 'intersectTriangle');
  return (triangle + '\n\n' + query + '\n')
    .replace(/\bcharacterBvhQuery\b/g, queryName)
    .replace(/\bcharacterTris\b/g, bufferName)
    .replace(/\bintersectTriangle\b/g, queryName + 'Triangle');
}
