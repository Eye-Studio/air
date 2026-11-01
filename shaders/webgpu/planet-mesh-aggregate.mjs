import { createPlanetMeshRaySceneWGSL } from './planet-mesh-ray-scene.mjs';

function once(source, before, after) {
  if (source.split(before).length !== 2) throw Error('Planet aggregate shader anchor: ' + before);
  return source.replace(before, after);
}

/** Reuse the validated hierarchy through binding16's terrainPatch suffix.
 * Header is an explicit per-view argument, never invocation-private global
 * mutable state. The ordinary terrain prefix remains separately bounded.
 */
export function createPlanetMeshAggregateWGSL(characterWGSL, { terrainFloats, maskBody = false } = {}) {
  if(typeof maskBody!=='boolean')throw TypeError('Planet aggregate body mask capability');
  if (!Number.isSafeInteger(terrainFloats) || terrainFloats < 1 || terrainFloats >= 2 ** 24) throw RangeError('Planet aggregate terrain prefix');
  let source = createPlanetMeshRaySceneWGSL(characterWGSL);
  const wrapper = source.indexOf('fn planetMeshSceneQuery(');
  if (wrapper < 0) throw Error('Planet aggregate wrapper anchor');
  source = source.slice(0, wrapper);
  source = once(source, 'triBase: i32, stopOnHit: bool) -> vec4f', 'triBase: i32, geometryBase: i32, stopOnHit: bool) -> vec4f');
  source = once(source, 'triBase: i32, stopOnHit: bool) -> PlanetMeshSceneHit', 'triBase: i32, header: i32, stopOnHit: bool) -> PlanetMeshSceneHit');
  const top = source.indexOf('fn planetMeshTopQuery(');
  source = source.slice(0, top) + once(source.slice(top), '  var node = 0;', `  let nodeBase = i32(terrainPatch[header+5]);
  let descriptorBase = i32(terrainPatch[header+6]);
  let geometryBase = i32(terrainPatch[header+7]);
  var node = 0;`);
  source = once(source, 'i32(planetRayDescriptors[m+4]), stopOnHit);', 'i32(planetRayDescriptors[m+4]), geometryBase, stopOnHit);');
  for (const [name, base] of [['planetRayGeometry', 'geometryBase'], ['planetRayNodes', 'nodeBase'], ['planetRayDescriptors', 'descriptorBase']]) {
    let count = 0;
    source = source.replace(new RegExp('\\b' + name + '\\[([^\\[\\]\\n]+)\\]', 'g'), (_, index) => { count++; return 'terrainPatch[' + base + ' + (' + index + ')]'; });
    if (!count || source.includes(name)) throw Error('Planet aggregate buffer projection: ' + name);
  }
  let result = source + `
fn planetAggregateInteger(value: f32, low: i32, high: i32) -> bool {
  return value >= f32(low) && value <= f32(high) && floor(value) == value;
}
fn planetMeshAggregateQuery(ro: vec3f, rd: vec3f, maxDist: f32, header: i32, stopOnHit: bool) -> PlanetMeshSceneHit {
  let miss = PlanetMeshSceneHit(vec4f(-1.0,0.0,0.0,-1.0),-1);
  let size = i32(min(arrayLength(&terrainPatch),16777215u));
  if (header < ${terrainFloats} || header > size-16 || header%64 != 0) { return miss; }
  if (terrainPatch[header] != 638217.0 || terrainPatch[header+1] != 1.0
    || !planetAggregateInteger(terrainPatch[header+2],1,16777215)
    || !planetAggregateInteger(terrainPatch[header+3],1,8191)
    || !planetAggregateInteger(terrainPatch[header+4],1,4096)
    || !planetAggregateInteger(terrainPatch[header+5],${terrainFloats},size)
    || !planetAggregateInteger(terrainPatch[header+6],${terrainFloats},size)
    || !planetAggregateInteger(terrainPatch[header+7],${terrainFloats},size)
    || !planetAggregateInteger(terrainPatch[header+8],1,size)
    || !planetAggregateInteger(terrainPatch[header+9],0,2)
    || terrainPatch[header+10] != ${terrainFloats}.0 || terrainPatch[header+11] != f32(size)
    || any(vec4f(terrainPatch[header+12],terrainPatch[header+13],terrainPatch[header+14],terrainPatch[header+15]) != vec4f(0.0))) { return miss; }
  let nodes = i32(terrainPatch[header+3]);
  let chunks = i32(terrainPatch[header+4]);
  let nodeBase = i32(terrainPatch[header+5]);
  let descriptorBase = i32(terrainPatch[header+6]);
  let geometryBase = i32(terrainPatch[header+7]);
  let geometryWords = i32(terrainPatch[header+8]);
  let viewSlot = i32(terrainPatch[header+9]);
  let firstView = ((${terrainFloats}+63)/64)*64;
  let stride = ((16+nodes*8+chunks*8+63)/64)*64;
  if (nodes != chunks*2-1 || nodeBase != header+16 || descriptorBase != nodeBase+nodes*8
    || header != firstView+viewSlot*stride || geometryBase < header+stride
    || geometryBase > firstView+3*stride || (geometryBase-firstView)%stride != 0
    || geometryBase+geometryWords != size) { return miss; }
  return planetMeshTopQuery(ro,rd,maxDist,nodes,nodes*8,header,stopOnHit);
}
`;
  if(maskBody){
    const top=result.indexOf('fn planetMeshTopQuery(');
    let leaf=result.slice(0,top);
    leaf=once(leaf,'geometryBase: i32, stopOnHit: bool) -> vec4f',
      'geometryBase: i32, maskOrigin: vec3f, maskShift: f32, stopOnHit: bool) -> vec4f');
    leaf=once(leaf,'if (hit.x > 0.0 && hit.x < best) {',
      'if (hit.x > 0.0 && hit.x < best && hit.x + maskShift > 0.01\n          && !gravityBodySphereRootMasked(maskOrigin, rd, hit.x + maskShift)) {');
    let masked=once(result.slice(top),'geometryBase, stopOnHit);','geometryBase, maskOrigin, shift, stopOnHit);');
    masked=once(masked,'triBase: i32, header: i32, stopOnHit: bool) -> PlanetMeshSceneHit',
      'triBase: i32, header: i32, maskOrigin: vec3f, stopOnHit: bool) -> PlanetMeshSceneHit');
    masked=once(masked,'maxDist: f32, header: i32, stopOnHit: bool) -> PlanetMeshSceneHit',
      'maxDist: f32, header: i32, maskOrigin: vec3f, stopOnHit: bool) -> PlanetMeshSceneHit');
    masked=once(masked,'planetMeshTopQuery(ro,rd,maxDist,nodes,nodes*8,header,stopOnHit)',
      'planetMeshTopQuery(ro,rd,maxDist,nodes,nodes*8,header,maskOrigin,stopOnHit)');
    result=leaf+masked;
  }
  return result;
}
