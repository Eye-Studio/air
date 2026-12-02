// Diagnostic only: no IO, host state, pass changes, or default installation.
const FILE = 'specular-expand.wgsl';
const PINS = Object.freeze({
  intersectGlobalReliefDistance: 0xb3525c92,
  intersectGlobalRelief: 0x5d980a84,
  intersectGravityBodyHit: 0x9c8eb68b,
  traceOpaqueSceneResult: 0x0c32a4b6,
  traceSceneResult: 0x8a7c2a74,
  traceScene: 0xb9e62eb3,
});

function range(source, name) {
  const token = `fn ${name}(`;
  const start = source.indexOf(token);
  if (start < 0 || source.indexOf(token, start + 1) >= 0) throw Error(`Nearest body function: ${name}`);
  const open = source.indexOf('{', start);
  let end = open + 1, depth = 1;
  while (depth && end < source.length) {
    if (source[end] === '{') depth++;
    if (source[end] === '}') depth--;
    end++;
  }
  if (depth || open < 0) throw Error(`Nearest body range: ${name}`);
  return { start, end, text: source.slice(start, end) };
}

function once(source, before, after) {
  const at = source.indexOf(before);
  if (at < 0 || source.indexOf(before, at + before.length) >= 0) throw Error(`Nearest body anchor: ${before}`);
  return source.slice(0, at) + after + source.slice(at + before.length);
}

/** Clone only Hit-only traceScene in Expand. Full Result/bodyDistance APIs stay byte-identical. */
export function applyNearestBodyHitGraph(graph, functionRange = range) {
  const source = graph?.files?.[FILE];
  if (typeof source !== 'string' || source.includes('fn nearestBody')) throw Error('Nearest body graph/domain');
  const funcs = {};
  for (const [name, pin] of Object.entries(PINS)) {
    const found = functionRange(source, name);
    if (!found || source.slice(found.start, found.end) !== found.text) throw Error(`Nearest body invalid range: ${name}`);
    // a3d118fbb adds the view ray only to material sampling, not hit selection.
    const groundCall = 'sampleGroundTexture(bodyN, photoFootprint, rd)';
    const pinSource = name === 'traceOpaqueSceneResult' && found.text.includes(groundCall)
      ? once(found.text, groundCall, 'sampleGroundTexture(bodyN, photoFootprint)')
      : found.text;
    let hash = 2166136261;
    for (const c of pinSource) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619) >>> 0;
    if (hash !== pin) throw Error(`Nearest body canonical drift: ${name}`);
    funcs[name] = found.text;
  }
  let distance = once(funcs.intersectGlobalReliefDistance,
    'fn intersectGlobalReliefDistance(ro: vec3f, rd: vec3f, minT: f32, maxT: f32)',
    'fn nearestBodyReliefDistance(ro: vec3f, rd: vec3f, minT: f32, maxT: f32, knownT: f32)');
  // Do not truncate tExit: the canonical endpoint, retries, tolerance and bracket
  // returns run first. Subsequent canonical roots cannot precede accepted tNext.
  distance = once(distance, '    t = tNext;',
    `    if (knownT > 0.0 && knownT < 1.0e30 && tNext >= knownT
      && tNext >= t && abs(f) < 1.0e30 && abs(fNext) < 1.0e30
      && rate > 0.0 && rate < 1.0e30) { return miss; }
    t = tNext;`);
  let relief = once(funcs.intersectGlobalRelief,
    'fn intersectGlobalRelief(ro: vec3f, rd: vec3f, minT: f32, maxT: f32)',
    'fn nearestBodyRelief(ro: vec3f, rd: vec3f, minT: f32, maxT: f32, knownT: f32)');
  relief = once(relief, 'intersectGlobalReliefDistance(ro, rd, minT, maxT)',
    'nearestBodyReliefDistance(ro, rd, minT, maxT, knownT)');
  relief = once(relief, '  if (t < 0.0) { return vec4f(-1.0); }',
    '  if (t < 0.0 || (knownT > 0.0 && t >= knownT)) { return vec4f(-1.0); }');
  let body = once(funcs.intersectGravityBodyHit,
    'fn intersectGravityBodyHit(ro: vec3f, rd: vec3f)',
    'fn nearestBodyHit(ro: vec3f, rd: vec3f, knownT: f32)');
  body = once(body, 'intersectGlobalRelief(ro, rd, 0.01, 1.0e12)',
    'nearestBodyRelief(ro, rd, 0.01, 1.0e12, knownT)');
  let opaque = once(funcs.traceOpaqueSceneResult, 'fn traceOpaqueSceneResult(', 'fn nearestBodyOpaque(');
  opaque = once(opaque, '-> SceneTraceResult', '-> Hit');
  opaque = once(opaque, 'intersectGravityBodyHit(ro, rd)', 'nearestBodyHit(ro, rd, hit.t)');
  opaque = once(opaque, 'return SceneTraceResult(hit, tBody);', 'return hit;');
  let scene = once(funcs.traceSceneResult, 'fn traceSceneResult(', 'fn nearestBodyScene(');
  scene = once(scene, '-> SceneTraceResult', '-> Hit');
  scene = once(scene, '  let opaque = traceOpaqueSceneResult(ro, rd, skipRing);\n  var hit = opaque.hit;',
    '  var hit = nearestBodyOpaque(ro, rd, skipRing);');
  scene = once(scene, 'return SceneTraceResult(hit, opaque.bodyDistance);', 'return hit;');
  const entry = once(funcs.traceScene, 'traceSceneEx(ro, rd, 0.0)', 'nearestBodyScene(ro, rd, 0.0)');
  const changed = once(source, funcs.traceScene, entry);
  return { ...graph, files: { ...graph.files, [FILE]: `${distance}\n${relief}\n${body}\n${opaque}\n${scene}\n${changed}` } };
}
