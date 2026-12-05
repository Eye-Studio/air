const marker = '// pointPairActorCoordinateReuse:v4-narrow-actor-in-support\n';
const pins = Object.freeze({
  globalReliefTraceSample: [0xca82fedf],
  globalReliefPointTraceDistance: [0xc5af8e4d],
  globalReliefPointLocalTrace: [0x4a256062],
});

function once(text, before, after) {
  if (text.split(before).length !== 2) throw Error('Point pair actor coordinate reuse anchor drift');
  return text.replace(before, after);
}

/** Tools-only exact v4 fusion: hoist actor frame/coordinate once when actor broad
 * phase is inside support, reuse only in the narrow branch actor-in-support and
 * camera-outside path for local trace. Caller must apply point-pair-relief source first. */
export function fusePointPairActorCoordinateReuse(source, functionRange) {
  if (typeof source !== 'string' || typeof functionRange !== 'function'
      || source.split('// pointPairReliefSource:v3-v4-parent1\n').length !== 2
      || source.includes('pointPairActorCoordinateReuse:')) {
    throw TypeError('Fresh point-pair relief source required');
  }
  const get = name => {
    const range = functionRange(source, name);
    if (!range || source.slice(range.start, range.end) !== range.text
        || !range.text.startsWith('fn ' + name + '(')) throw Error('Point pair actor coordinate function range changed');
    let hash = 2166136261;
    for (const character of range.text) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619) >>> 0;
    if (!pins[name].includes(hash)) throw Error('Point pair actor coordinate canonical drift: ' + name);
    return range;
  };
  const trace = get('globalReliefTraceSample');
  let distance = get('globalReliefPointTraceDistance').text;
  distance = once(distance, 'fn globalReliefPointTraceDistance(d: u32, pos: vec3f)',
    'fn pointPairActorTraceDistance(frame: PointHeightFrame, coordinate: vec2f)');
  distance = once(distance, `  let broad = globalReliefPointDistanceAt(d, pos);
  if (broad > 1.0) { return broad; }
  let frame = globalReliefPointFrameAt(d);
  let coordinate = pointHeightCoordinate(frame, pos);
`, '');
  let local = get('globalReliefPointLocalTrace').text;
  local = once(local, 'fn globalReliefPointLocalTrace(d: u32, pos: vec3f, rd: vec3f, safeDistance: f32)',
    'fn pointPairActorLocalTrace(d: u32, pos: vec3f, rd: vec3f, safeDistance: f32, frame: PointHeightFrame, coordinate: vec2f)');
  local = once(local, `  let frame = globalReliefPointFrameAt(d);
  let coordinate = pointHeightCoordinate(frame, pos);
`, '');
  const legacyBlock = `    let d = u32(globalRelief[15]);
    var distance = globalReliefPointTraceDistance(d, pos);
    var localDescriptor = d;
    if (globalRelief[0] == 4.0) {
      let camera = u32(globalRelief[d + 37u]);
      let cameraDistance = globalReliefPointTraceDistance(camera, pos);
      if (distance <= 1.0 && cameraDistance > 1.0) {
        let field = globalReliefField(pos);
        let bound = globalRelief[d + 39u];
        let rate = min(bound * length(rd), length(rd) + sqrt(max(0.0, bound * bound - 1.0)) * tangentSpeed);
        let local = globalReliefPointLocalTrace(d, pos, rd, min(cameraDistance, abs(field) / rate * length(rd)));
        if (local.x > 0.0 && local.y > 1.0) { return vec4f(field, min(bound, local.x), min(cameraDistance, local.y), local.z); }
        return vec4f(field, bound, cameraDistance, 0.0);
      }`;
  const fusedBlock = `    let d = u32(globalRelief[15]);
    var distance: f32;
    var localDescriptor = d;
    if (globalRelief[0] == 4.0) {
      let actorBroad = globalReliefPointDistanceAt(d, pos);
      let camera = u32(globalRelief[d + 37u]);
      let cameraDistance = globalReliefPointTraceDistance(camera, pos);
      if (actorBroad > 1.0) {
        distance = actorBroad;
      } else if (actorBroad <= 1.0) {
        let pairReuseActorFrame = globalReliefPointFrameAt(d);
        let pairReuseActorCoordinate = pointHeightCoordinate(pairReuseActorFrame, pos);
        distance = pointPairActorTraceDistance(pairReuseActorFrame, pairReuseActorCoordinate);
        if (distance <= 1.0 && cameraDistance > 1.0) {
          let field = globalReliefField(pos);
          let bound = globalRelief[d + 39u];
          let rate = min(bound * length(rd), length(rd) + sqrt(max(0.0, bound * bound - 1.0)) * tangentSpeed);
          let local = pointPairActorLocalTrace(d, pos, rd, min(cameraDistance, abs(field) / rate * length(rd)), pairReuseActorFrame, pairReuseActorCoordinate);
          if (local.x > 0.0 && local.y > 1.0) { return vec4f(field, min(bound, local.x), min(cameraDistance, local.y), local.z); }
          return vec4f(field, bound, cameraDistance, 0.0);
        }
      } else {
        distance = globalReliefPointTraceDistance(d, pos);
      }`;
  let fused = once(trace.text, legacyBlock, fusedBlock);
  fused = once(fused, `      distance = min(distance, cameraDistance);
    }
    if (distance > 1.0) {`,
    `      distance = min(distance, cameraDistance);
    } else {
      distance = globalReliefPointTraceDistance(d, pos);
    }
    if (distance > 1.0) {`);
  for (const text of ['globalReliefPointFrame()', 'globalRelief[d + 38u]',
    'localDescriptor = select(0u, camera, distance > 1.0 && cameraDistance <= 1.0 && separate)',
    'globalReliefPointLocalTrace(localDescriptor, pos, rd, abs(field) / rate * length(rd))']) {
    if (fused.split(text).length !== 2) throw Error('Point pair actor coordinate policy tail drift');
  }
  return marker + source.slice(0, trace.start) + distance + '\n' + local + '\n'
    + fused + source.slice(trace.end);
}