// Candidate only: dry GlassExpand 1104B. Prepare already stores traceSceneResult at exitRo/exitDir.
// Skip redundant resolveSceneHit on canonical transmission miss (t == -1.0); retain requery for t == 0.
const FILE = 'glass-expand.wgsl';
const PINS = Object.freeze({
  resolveSceneHit: 0xc24bdbab,
  traceSceneResult: 0x8a7c2a74,
});

const MISS_REUSE = `  if (leg.reflectPolicy < 0.5 && leg.fullShade > 0.5 && leg.hit.t <= 0.0) {
    if (leg.hit.t == -1.0) {
      skipAtm = 1.0;
      dist = leg.hit.t;
    } else {
      resolved = resolveSceneHit(leg.ro, leg.rd, 1.0);
      if (resolved.t < 0.0) { skipAtm = 1.0; }
      dist = resolved.t;
    }
  }`;

const MISS_REPEAT = `  if (leg.reflectPolicy < 0.5 && leg.fullShade > 0.5 && leg.hit.t <= 0.0) {
    resolved = resolveSceneHit(leg.ro, leg.rd, 1.0);
    if (resolved.t < 0.0) { skipAtm = 1.0; }
    dist = resolved.t;
  }`;

function range(source, name) {
  const token = `fn ${name}(`;
  const start = source.indexOf(token);
  if (start < 0 || source.indexOf(token, start + 1) >= 0) throw Error(`Glass miss reuse function: ${name}`);
  const open = source.indexOf('{', start);
  let end = open + 1, depth = 1;
  while (depth && end < source.length) {
    if (source[end] === '{') depth++;
    if (source[end] === '}') depth--;
    end++;
  }
  if (depth || open < 0) throw Error(`Glass miss reuse range: ${name}`);
  return { start, end, text: source.slice(start, end) };
}

function once(source, before, after) {
  const at = source.indexOf(before);
  if (at < 0 || source.indexOf(before, at + before.length) >= 0) throw Error(`Glass miss reuse anchor: ${before.slice(0, 40)}`);
  return source.slice(0, at) + after + source.slice(at + before.length);
}

function fnv(text) {
  let hash = 2166136261;
  for (const c of text) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619) >>> 0;
  return hash;
}

/** Pure graph transform: only GlassExpand in dry five-stage 1104B production assembly. */
export function applyGlassTransmissionMissReuseGraph(graph, functionRange = range) {
  const source = graph?.files?.[FILE];
  if (typeof source !== 'string' || source.includes('preparedTransmissionMissReuseApplied')) {
    throw Error('Glass transmission miss reuse graph/domain');
  }
  if (graph.manifest?.primaryWater !== false || graph.manifest?.bytesPerPixel !== 1104) {
    throw Error('Glass transmission miss reuse ABI');
  }
  for (const [name, pin] of Object.entries(PINS)) {
    const found = functionRange(source, name);
    if (!found || source.slice(found.start, found.end) !== found.text) throw Error(`Glass miss reuse invalid range: ${name}`);
    if (fnv(found.text) !== pin) throw Error(`Glass miss reuse canonical drift: ${name}`);
  }
  if (!source.includes(MISS_REPEAT)) throw Error('Glass miss reuse expansion policy missing');
  const changed = once(source, MISS_REPEAT, MISS_REUSE + '\n// preparedTransmissionMissReuseApplied\n');
  return { ...graph, files: { ...graph.files, [FILE]: changed } };
}