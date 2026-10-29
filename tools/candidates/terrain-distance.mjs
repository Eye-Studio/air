// Exact scalar projection of the canonical DDA, isolated until GPU/cost gates pass.
export function functionText(source, name) {
  const start = source.indexOf(`fn ${name}(`), open = source.indexOf('{', start);
  if (start < 0 || open < 0) throw Error(`Missing terrain function ${name}`);
  let end = open + 1, depth = 1;
  while (depth && end < source.length) {
    if (source[end] === '{') depth++;
    if (source[end] === '}') depth--;
    end++;
  }
  if (depth) throw Error(`Unclosed terrain function ${name}`);
  return source.slice(start, end);
}
function once(source, before, after) {
  if (source.split(before).length !== 2) throw Error(`Terrain distance anchor changed: ${before}`);
  return source.replace(before, after);
}
export function scalarTerrainQueries(source) {
  if (source.includes('fn intersectTerrainPatchDistance(')) throw Error('Terrain distance already installed');
  let local = functionText(source, 'intersectTerrainPatchLocalAt');
  local = once(local, 'fn intersectTerrainPatchLocalAt(', 'fn intersectTerrainPatchDistanceLocalAt(');
  local = once(local, '-> vec4f', '-> f32');
  local = local.replaceAll('return vec4f(-1.0);', 'return -1.0;');
  local = once(local, '  var bestN = vec3f(0.0, 1.0, 0.0);\n', '');
  for (const triangle of ['a.x, a.y, a.z, c.x, c.y, c.z, b.x, b.y, b.z',
    'b.x, b.y, b.z, c.x, c.y, c.z, d.x, d.y, d.z']) {
    local = once(local, `      bestN = terrainTriangleNormalLocal(${triangle});\n`, '');
  }
  local = once(local, 'return vec4f(bestT, bestN);', 'return bestT;');
  let at = functionText(source, 'intersectTerrainPatchAt');
  at = once(at, 'fn intersectTerrainPatchAt(', 'fn intersectTerrainPatchDistanceAt(');
  at = once(at, '-> vec4f', '-> f32');
  at = at.replaceAll('return vec4f(-1.0);', 'return -1.0;');
  at = once(at, 'intersectTerrainPatchLocalAt(', 'intersectTerrainPatchDistanceLocalAt(');
  at = once(at, 'if (hit.x < 0.0)', 'if (hit < 0.0)');
  const normalTail = `  let nScene = terrainLocalDirToSceneAt(base, hit.yzw);
  let nLen = length(nScene);
  return vec4f(hit.x, select(vec3f(0.0, 1.0, 0.0), nScene / nLen, nLen > 1.0e-20));`;
  at = once(at, normalTail, '  return hit;');
  let patches = functionText(source, 'intersectTerrainPatch');
  patches = once(patches, 'fn intersectTerrainPatch(', 'fn intersectTerrainPatchDistance(');
  patches = once(patches, '-> vec4f', '-> f32');
  patches = once(patches, '  var bestN = vec3f(0.0, 1.0, 0.0);\n', '');
  patches = once(patches, 'intersectTerrainPatchAt(', 'intersectTerrainPatchDistanceAt(');
  patches = once(patches, '      bestN = hit.yzw;\n', '');
  patches = patches.replaceAll('hit.x', 'hit').replaceAll('return vec4f(-1.0);', 'return -1.0;');
  patches = once(patches, 'return vec4f(bestT, bestN);', 'return bestT;');
  let result = source + '\n' + local + '\n' + at + '\n' + patches;
  const distanceName = source.includes('fn intersectGravityBodyDistanceHit(')
    ? 'intersectGravityBodyDistanceHit' : 'intersectGravityBodyHit';
  const body = functionText(source, distanceName);
  const scalarBody = once(body, 'let terrain = intersectTerrainPatch(ro, rd, terrainMinT, 1.0e12);',
    'let terrain = vec4f(intersectTerrainPatchDistance(ro, rd, terrainMinT, 1.0e12), vec3f(0.0));');
  if (distanceName === 'intersectGravityBodyDistanceHit') result = once(result, body, scalarBody);
  else {
    result += '\n' + once(scalarBody, 'fn intersectGravityBodyHit(', 'fn intersectGravityBodyDistanceHit(');
    result = once(result, 'return intersectGravityBodyHit(ro, rd).t;', 'return intersectGravityBodyDistanceHit(ro, rd).t;');
  }
  const occlusion = functionText(source, 'gravityBodyOccluded');
  result = once(result, occlusion, once(once(occlusion,
    'let terrain = intersectTerrainPatch(ro, rd, terrainMinT, 1.0e12);',
    'let terrain = intersectTerrainPatchDistance(ro, rd, terrainMinT, 1.0e12);'),
  'return terrain.x > terrainMinT;', 'return terrain > terrainMinT;'));
  return result;
}
