// OFF candidate: reuse the existing directional actor bound in overlapping windows.
const PINS = Object.freeze({
  pointHeightCoordinate: 0x9f3f7bda, pointHeightSample: 0x20504069,
  globalReliefPointFrameAt: 0x279f48f8, globalReliefPointFrame: 0xd3cbac27,
  globalReliefPointSampleAt: 0xde81704b, globalReliefPointSample: 0xb2fe1cc2,
  globalReliefPointActorMask: 0xf88f920a, globalReliefPointLocalTrace: 0x4a256062,
  globalReliefField: 0x59e9b086, globalReliefTraceSample: 0xca82fedf,
  globalReliefDirection: 0xb05833af, globalReliefRadialAltitude: 0x162c8fef,
  globalReliefPointVector: 0x0d761739, globalReliefIntervalProduct: 0xfa20db58,
  globalReliefLatLon: 0xd27bec75,
});
const CALL = `      if (distance <= 1.0 && cameraDistance <= 1.0) {
        let plateau = actorPlateauTrace(pos, rd, tangentSpeed, d);
        if (plateau.w == 1.0) { return plateau; }
      }
`;
const HELPER = `fn actorPlateauTrace(pos: vec3f, rd: vec3f, tangentSpeed: f32, d: u32) -> vec4f {
  let invalid = vec4f(0.0, 0.0, 0.0, -1.0);
  let moat = globalRelief[d + 38u];
  if (!(moat >= 1.0 && moat <= 64.0 && moat == floor(moat))) { return invalid; }
  let frame = globalReliefPointFrame();
  let size = vec2f(frame.east.w, frame.north.w);
  if (!(all(size >= vec2f(4.0)) && all(size <= vec2f(1025.0)) && all(size == floor(size))
    && frame.up.w >= 1.0 && frame.up.w <= 64.0)) { return invalid; }
  let last = size - vec2f(1.0);
  let coordinate = pointHeightCoordinate(frame, pos);
  if (!(all(coordinate >= vec2f(0.0)) && all(coordinate <= last))) { return invalid; }
  let lower = clamp(floor(coordinate) - vec2f(1.0), vec2f(0.0), last - vec2f(3.0));
  let upper = lower + vec2f(3.0);
  // The WHOLE existing trace rectangle must remain inside weight-one/mask-zero support.
  if (!(all(lower > vec2f(frame.up.w + 0.125))
    && all(upper < last - vec2f(frame.up.w + 0.125))
    && all(coordinate - lower > vec2f(0.125)) && all(upper - coordinate > vec2f(0.125)))) { return invalid; }
  let rdLen = length(rd);
  let bound = globalRelief[6];
  if (!(rdLen > 1e-12 && rdLen < 1e20 && tangentSpeed >= 0.0 && tangentSpeed <= rdLen
    && bound >= 1.0 && bound <= 10000.0)) { return invalid; }
  let field = globalReliefField(pos);
  if (!(abs(field) < 1e20)) { return invalid; }
  let rate = min(bound * rdLen, rdLen + sqrt(max(0.0, bound * bound - 1.0)) * tangentSpeed);
  if (!(rate > 0.0 && rate < 1e20)) { return invalid; }
  let local = globalReliefPointLocalTrace(d, pos, rd, abs(field) / rate * rdLen);
  if (!(local.z == 1.0 && local.x > 0.0 && local.x * rdLen < rate
    && local.y > 1.0 && local.y < 1e20)) { return invalid; }
  return vec4f(field, local.x, local.y, 1.0);
}
`;

/** No registration/default: field graph, geometry, resources and marcher stay unchanged.
 * Domain/reach arithmetic inherits existing local-trace numerical assumptions;
 * source admission and Naga are not a numerical certificate or GPU acceptance.
 */
export function buildActorPlateauTrace(source, functionRange) {
  if (typeof source !== 'string' || source.length > 4 * 1024 * 1024
    || typeof functionRange !== 'function' || source.includes('actorPlateauTrace'))
    throw TypeError('Fresh canonical actor plateau source required');
  const ranges = {};
  for (const [name, pin] of Object.entries(PINS)) {
    const matches = [...source.matchAll(new RegExp(`\\bfn\\s+${name}\\s*\\(`, 'g'))];
    if (matches.length !== 1) throw Error(`Actor plateau range drift: ${name}`);
    const r = functionRange(source, name);
    if (!r || !Number.isSafeInteger(r.start) || !Number.isSafeInteger(r.end)
      || r.start !== matches[0].index || r.end <= r.start || source.slice(r.start, r.end) !== r.text)
      throw Error(`Actor plateau range drift: ${name}`);
    let hash = 2166136261;
    for (let i = 0; i < r.text.length; i++) hash = Math.imul(hash ^ r.text.charCodeAt(i), 16777619) >>> 0;
    if (hash !== pin) throw Error(`Actor plateau policy drift: ${name}`);
    ranges[name] = r;
  }
  const r = ranges.globalReliefTraceSample;
  const anchor = '      let cameraDistance = globalReliefPointTraceDistance(camera, pos);\n';
  if (r.text.split(anchor).length !== 2) throw Error('Actor plateau branch drift');
  return source.slice(0, r.start) + HELPER + r.text.replace(anchor, anchor + CALL) + source.slice(r.end);
}
