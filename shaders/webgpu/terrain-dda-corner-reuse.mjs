import { createHash } from 'node:crypto';

// Tools-only candidate. Pin the entire current leaf, not just the edited loads.
const NAME = 'intersectTerrainPatchLocalAt';
const SHA256 = '8c086acf9880e635d28495939185d8c9ada32f76ffc7c4df611dee06c98ba478';
const LOOP = '  for (var step = 0; step < maxSteps; step = step + 1) {';
const LOADS = `    let a = terrainCornerLocalAt(base, i, j, count, minX, minZ, spacing);
    let b = terrainCornerLocalAt(base, i + 1, j, count, minX, minZ, spacing);
    let c = terrainCornerLocalAt(base, i, j + 1, count, minX, minZ, spacing);
    let d = terrainCornerLocalAt(base, i + 1, j + 1, count, minX, minZ, spacing);`;
const STATE = `  // terrainDdaCornerReuse:v1 (invocation-local, immutable patch payload)
  var ddaCornerReady = false;
  var ddaCornerI = 0;
  var ddaCornerJ = 0;
  var a = vec3f(0.0);
  var b = vec3f(0.0);
  var c = vec3f(0.0);
  var d = vec3f(0.0);
`;
const REUSE = `    if (ddaCornerReady && j == ddaCornerJ && i == ddaCornerI + 1) {
      a = b;
      c = d;
      b = terrainCornerLocalAt(base, i + 1, j, count, minX, minZ, spacing);
      d = terrainCornerLocalAt(base, i + 1, j + 1, count, minX, minZ, spacing);
    } else if (ddaCornerReady && j == ddaCornerJ && i == ddaCornerI - 1) {
      b = a;
      d = c;
      a = terrainCornerLocalAt(base, i, j, count, minX, minZ, spacing);
      c = terrainCornerLocalAt(base, i, j + 1, count, minX, minZ, spacing);
    } else if (ddaCornerReady && i == ddaCornerI && j == ddaCornerJ + 1) {
      a = c;
      b = d;
      c = terrainCornerLocalAt(base, i, j + 1, count, minX, minZ, spacing);
      d = terrainCornerLocalAt(base, i + 1, j + 1, count, minX, minZ, spacing);
    } else if (ddaCornerReady && i == ddaCornerI && j == ddaCornerJ - 1) {
      c = a;
      d = b;
      a = terrainCornerLocalAt(base, i, j, count, minX, minZ, spacing);
      b = terrainCornerLocalAt(base, i + 1, j, count, minX, minZ, spacing);
    } else {
      a = terrainCornerLocalAt(base, i, j, count, minX, minZ, spacing);
      b = terrainCornerLocalAt(base, i + 1, j, count, minX, minZ, spacing);
      c = terrainCornerLocalAt(base, i, j + 1, count, minX, minZ, spacing);
      d = terrainCornerLocalAt(base, i + 1, j + 1, count, minX, minZ, spacing);
    }
    ddaCornerReady = true;
    ddaCornerI = i;
    ddaCornerJ = j;`;

export function createTerrainDdaCornerReuseSource(source, functionRange) {
  if (typeof source !== 'string' || typeof functionRange !== 'function')
    throw TypeError('Terrain DDA source and functionRange required');
  if (/\b(?:ddaCorner\w*|terrainDdaCornerReuse)\b/.test(source))
    throw Error('Terrain DDA reapplication/name collision');
  const range = functionRange(source, NAME);
  if (!range || !Number.isSafeInteger(range.start) || !Number.isSafeInteger(range.end)
      || range.start < 0 || range.end <= range.start || range.end > source.length
      || source.slice(range.start, range.end) !== range.text
      || !range.text.startsWith('fn ' + NAME + '('))
    throw Error('Terrain DDA function range drift');
  if (createHash('sha256').update(range.text).digest('hex') !== SHA256)
    throw Error('Terrain DDA canonical source drift');
  for (const anchor of [LOOP, LOADS]) {
    if (range.text.split(anchor).length !== 2) throw Error('Terrain DDA exact anchor drift');
  }
  const replacement = range.text.replace(LOOP, STATE + LOOP).replace(LOADS, REUSE);
  return Object.freeze({
    source: source.slice(0, range.start) + replacement + source.slice(range.end),
    originalFunction: range.text, replacementFunction: replacement,
    functionName: NAME, initialCornerLoads: 4, cardinalCornerLoads: 2, diagonalCornerLoads: 4,
  });
}
