import { createTriangleBvhQueryWGSL } from './triangle-bvh-query.mjs';

const once = (source, before, after) => {
  if (source.split(before).length !== 2) throw Error('Planet ray scene source anchor: ' + before);
  return source.replace(before, after);
};

/** Both hierarchy levels project the SAME canonical traversal/slab predicate.
 * The top level changes only the primitive: a chunk query instead of a triangle.
 * Bind read-only f32 arrays planetRayGeometry, planetRayNodes,
 * planetRayDescriptors. Results describe packed geometry, not source-field error.
 */
export function createPlanetMeshRaySceneWGSL(characterWGSL) {
  const leaf = createTriangleBvhQueryWGSL(characterWGSL, { bufferName: 'planetRayGeometry', queryName: 'planetMeshLeafQuery' });
  let top = createTriangleBvhQueryWGSL(characterWGSL, { bufferName: 'planetRayNodes', queryName: 'planetMeshTopQuery' });
  const begin = top.indexOf('fn planetMeshTopQuery(');
  if (begin < 0) throw Error('Planet ray scene top source');
  top = top.slice(begin);
  top = once(top, 'stopOnHit: bool) -> vec4f', 'stopOnHit: bool) -> PlanetMeshSceneHit');
  top = once(top, '  var bestInfo = vec4f(-1.0, 0.0, 0.0, -1.0);',
    '  var bestInfo = PlanetMeshSceneHit(vec4f(-1.0, 0.0, 0.0, -1.0), -1);');
  const primitive = `      let t = triBase + tri * 16;
      let a = vec3f(planetRayNodes[t], planetRayNodes[t+1], planetRayNodes[t+2]);
      let c = vec3f(planetRayNodes[t+3], planetRayNodes[t+4], planetRayNodes[t+5]);
      let d = vec3f(planetRayNodes[t+6], planetRayNodes[t+7], planetRayNodes[t+8]);
      let hit = planetMeshTopQueryTriangle(ro, rd, a, c, d);`;
  top = once(top, primitive, `      let m = tri * 8;
      let offset = vec3f(planetRayDescriptors[m], planetRayDescriptors[m+1], planetRayDescriptors[m+2]);
      // Rebase far rays near the conservative chunk entry before computing
      // triangle barycentrics. FMA avoids subtracting large rounded products.
      let guard = max(0.01, abs(near) * 0.000003814697265625);
      let shift = max(0.0, near - guard);
      let localOrigin = fma(rd, vec3f(shift), ro - offset);
      let localHit = planetMeshLeafQuery(localOrigin, rd, best - shift,
        i32(planetRayDescriptors[m+3]), i32(planetRayDescriptors[m+4]), stopOnHit);
      let hit = vec4f(select(-1.0, localHit.x + shift, localHit.x > 0.0), localHit.yzw);`);
  top = once(top, 'if (stopOnHit) { return vec4f(hit.xyz, f32(tri)); }',
    'if (stopOnHit) { return PlanetMeshSceneHit(hit, tri); }');
  top = once(top, '        bestInfo = vec4f(hit.xyz, f32(tri));', '        bestInfo = PlanetMeshSceneHit(hit, tri);');
  return `struct PlanetMeshSceneHit { surface: vec4f, chunk: i32 }
${leaf}
${top}
fn planetMeshSceneQuery(ro: vec3f, rd: vec3f, maxDist: f32, nodes: i32, stopOnHit: bool) -> PlanetMeshSceneHit {
  return planetMeshTopQuery(ro, rd, maxDist, nodes, nodes * 8, stopOnHit);
}
`;
}
