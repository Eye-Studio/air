// Tools-only exact-work candidate. No renderer installation or ABI changes.
const FILE = 'specular-expand.wgsl';
const PINS = Object.freeze({
  intersectGravityBodyHit: 0x9c8eb68b,
  intersectGlobalRelief: 0x5d980a84,
  intersectGlobalReliefDistance: 0xb3525c92,
  globalReliefNormal: 0x8c530961,
  gravityBodySphereRootMasked: 0x2a64dcff,
  terrainExplicitRayMinT: 0xc74f82cb,
});
function once(text, before, after) {
  if (text.split(before).length !== 2) throw Error('Deferred normal anchor drift');
  return text.replace(before, after);
}

export function applyDeferredGlobalNormalSource(source, functionRange) {
  if (typeof source !== 'string' || typeof functionRange !== 'function'
      || source.includes('deferredGlobalNormalOwner')) throw Error('Unmodified relief source required');
  let target;
  for (const [name, expected] of Object.entries(PINS)) {
    const r = functionRange(source, name), token = `fn ${name}(`;
    if (!r || !Number.isInteger(r.start) || !Number.isInteger(r.end)
        || r.start < 0 || r.end <= r.start || r.end > source.length
        || source.slice(r.start, r.end) !== r.text || !r.text.startsWith(token)
        || source.indexOf(token) !== r.start || source.indexOf(token, r.start + 1) !== -1) {
      throw Error('Deferred normal range drift: ' + name);
    }
    let hash = 2166136261;
    for (const c of r.text) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619) >>> 0;
    if (hash !== expected) throw Error('Deferred normal policy drift: ' + name);
    if (name === 'intersectGravityBodyHit') target = r;
  }
  let text = once(target.text, 'var globalNormal = vec3f(0.0);',
    'var deferredGlobalNormalOwner = false;');
  text = once(text, 'let relief = intersectGlobalRelief(ro, rd, 0.01, 1.0e12);',
    'let relief = vec4f(intersectGlobalReliefDistance(ro, rd, 0.01, 1.0e12), vec3f(0.0));');
  text = once(text, 'globalNormal = relief.yzw;', 'deferredGlobalNormalOwner = true;');
  text = once(text, 'var n = globalNormal;', 'var n = vec3f(0.0);');
  text = once(text, '    n = terrain.yzw;',
    '    n = terrain.yzw;\n    deferredGlobalNormalOwner = false;');
  // Equal explicit roots do not replace the original global winner. Misses,
  // masked roots and sphere fallback keep the canonical zero normal here.
  text = once(text, '  out.t = bestT;',
    '  if (deferredGlobalNormalOwner) { n = globalReliefNormal(ro + rd * sphereT); }\n  out.t = bestT;');
  return source.slice(0, target.start) + text + source.slice(target.end);
}

export function applyDeferredGlobalNormalGraph(graph, functionRange) {
  if (graph?.manifest?.entryPoint !== 'specularMain' || typeof graph?.files?.[FILE] !== 'string') {
    throw TypeError('SpecularExpand graph required');
  }
  return { ...graph, files: { ...graph.files,
    [FILE]: applyDeferredGlobalNormalSource(graph.files[FILE], functionRange) } };
}
