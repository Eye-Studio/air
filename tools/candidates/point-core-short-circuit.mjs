// Tools-only attribution candidate. Endpoint f32/GPU equivalence is NOT certified.
const FILE = 'specular-expand.wgsl';
const PINS = Object.freeze({
  globalReliefField: 0x59e9b086,
  pointHeightSample: 0x20504069,
  pointHeightCoordinate: 0x9f3f7bda,
  globalReliefPointSampleAt: 0xde81704b,
  globalReliefPointSample: 0xb2fe1cc2,
  globalReliefPointFrame: 0xd3cbac27,
  globalReliefPointActorMask: 0xf88f920a,
  globalReliefHeaderOk: 0xf61438b1,
});

function range(source, name) {
  const token = `fn ${name}(`, start = source.indexOf(token);
  if (start < 0 || source.indexOf(token, start + 1) >= 0) throw Error(`Point core function: ${name}`);
  const open = source.indexOf('{', start);
  let end = open + 1, depth = 1;
  while (depth && end < source.length) {
    if (source[end] === '{') depth++;
    if (source[end] === '}') depth--;
    end++;
  }
  if (open < 0 || depth) throw Error(`Point core range: ${name}`);
  return { start, end, text: source.slice(start, end) };
}

function once(source, before, after) {
  const at = source.indexOf(before);
  if (at < 0 || source.indexOf(before, at + before.length) >= 0) throw Error(`Point core anchor: ${before}`);
  return source.slice(0, at) + after + source.slice(at + before.length);
}

/** Only Expand changes. Requires the canonical admitted finite v1..v4 packet domain.
 * A fully weighted actor sample is inside its footprint (pointHeightSample's
 * outside return precedes weighting). The SAME coordinate/frame in ActorMask
 * gives outside=(0,0); admitted v4 moat>=1 makes the camera mask exactly zero.
 * This is a real-arithmetic support proof, not a GPU mix/signed-zero certificate.
 */
export function applyPointCoreShortCircuitGraph(graph, functionRange = range) {
  const source = graph?.files?.[FILE];
  if (typeof source !== 'string' || source.includes('// point-core-short-circuit')) {
    throw Error('Point core requires an unmodified global Specular Expand graph');
  }
  let field;
  for (const [name, pin] of Object.entries(PINS)) {
    const found = functionRange(source, name);
    if (!found || source.slice(found.start, found.end) !== found.text) throw Error(`Point core invalid range: ${name}`);
    let hash = 2166136261;
    for (const c of found.text) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619) >>> 0;
    if (hash !== pin) throw Error(`Point core canonical drift: ${name}`);
    if (name === 'globalReliefField') field = found.text;
  }
  let changed = once(field, 'fn globalReliefField(pos: vec3f) -> f32 {',
    `fn globalReliefField(pos: vec3f) -> f32 {
  // point-core-short-circuit: experimental mix endpoint substitution.
  var sample = vec2f(0.0);
  if (globalRelief[0] >= 3.0) {
    sample = globalReliefPointSample(pos);
    if ((globalRelief[0] == 3.0 || globalRelief[0] == 4.0) && sample.y == 1.0) {
      return globalReliefRadialAltitude(pos) - sample.x;
    }
  }`);
  changed = once(changed, '    let sample = globalReliefPointSample(pos);\n', '');
  return { ...graph, files: { ...graph.files, [FILE]: once(source, field, changed) } };
}
