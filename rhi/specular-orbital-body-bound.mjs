import { bodyQueryBeforeLocals } from './specular-body-query-order.mjs';

export const ORBITAL_BODY_BOUND_GUARD = '  if (uGravityBodyRadius() > 1.0 && bodyT > 0.0 && limits.x > bodyT) { return -1.0; }\n';

/** Diagnostic only: reject a solver interval behind the admitted body root. */
export function orbitalBodyBoundExpand(source) {
  if (typeof source !== 'string' || source.includes('intersectOrbitalTorusBeforeBody')) throw TypeError('Fresh captured Expand required');
  const moved = bodyQueryBeforeLocals(source);
  const torusSignature = 'fn intersectOrbitalTorus(ro: vec3f, rd: vec3f) -> f32 {';
  const occurrences = [...source.matchAll(/\bfn\s+intersectOrbitalTorus\s*\(/g)];
  const torusStart = occurrences[0]?.index, torusEnd = source.indexOf('\n}\n', torusStart) + 2;
  const torus = source.slice(torusStart, torusEnd);
  let hash = 2166136261;
  for (const c of torus) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619) >>> 0;
  if (occurrences.length !== 1 || !torus.startsWith(torusSignature) || torus.length !== 1043 || hash !== 0xdc3aeeac)
    throw Error('Orbital interval source drift');
  const outer = '  let outer = orbitalCylinderRange(o, d, r);';
  if (torus.split(outer).length !== 2) throw Error('Orbital interval guard seam');
  const clone = torus.replace(torusSignature,
    'fn intersectOrbitalTorusBeforeBody(ro: vec3f, rd: vec3f, bodyT: f32) -> f32 {')
    .replace(outer, ORBITAL_BODY_BOUND_GUARD + outer);
  const signature = 'fn traceOpaqueSceneResult(ro: vec3f, rd: vec3f, skipRing: f32) -> SceneTraceResult {\n';
  const start = moved.indexOf(signature), finish = moved.indexOf('  return SceneTraceResult(hit, tBody);\n}', start);
  const call = '    let tRing = intersectOrbitalTube(ro, rd);';
  const body = moved.slice(start, finish);
  if (start < 0 || finish < start || body.split(call).length !== 2) throw Error('Orbital body call source drift');
  const changed = body.replace(call, '    let tRing = intersectOrbitalTorusBeforeBody(ro, rd, bodyHit.t);');
  return clone + '\n' + moved.slice(0, start) + changed + moved.slice(finish);
}
