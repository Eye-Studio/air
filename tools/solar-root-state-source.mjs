function once(source, before, after) {
  if (source.split(before).length !== 2) throw Error('Solar root-state anchor changed: ' + before);
  return source.replace(before, after);
}

/** Adds a bounded tail to the existing diagnostic buffer, not physical records. */
export function createSolarRootStateSource(source, range, { targets, width, height }) {
  if (typeof source !== 'string' || typeof range !== 'function' || source.includes('solarRootFinish')
    || !source.includes('struct SolarWorkRecord {') || !source.includes('var<private> solarWorkScope: u32;')) {
    throw Error('Unmodified integer Solar diagnostic required');
  }
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || width * height > 1048576
    || !Array.isArray(targets) || targets.length < 1 || targets.length > 8) throw Error('Bounded root targets required');
  const seen = new Set();
  const coordinates = targets.map(p => {
    if (!Array.isArray(p) || p.length !== 2 || !p.every(Number.isInteger) || p[0] < 0 || p[1] < 0
      || p[0] >= width || p[1] >= height || seen.has(p.join(','))) throw Error('Unique in-frame root targets required');
    seen.add(p.join(',')); return [...p];
  });
  const edit = (name, transform) => {
    const fn = range(source, name); source = source.slice(0, fn.start) + transform(fn.text) + source.slice(fn.end);
  };
  edit('specularMain', fn => once(fn, '  solarWorkScope = 0u;', `  solarRootTarget = 0xffffffffu;
  solarRootSample = 0u;
${coordinates.map(([x, y], i) => `  if (all(pixel == vec2i(${x}, ${y}))) { solarRootTarget = ${i}u; }`).join('\n')}
  solarWorkScope = 0u;`));
  edit('intersectGlobalReliefDistance', fn => {
    let out = once(fn, '  let miss = -1.0;', `  solarRootEvent = 0xffffffffu;
  solarRootFlags = 0u;
  solarRootRo = vec4f(ro, minT);
  solarRootRd = vec4f(rd, maxT);
  solarRootA = vec4f(0.0); solarRootB = vec4f(0.0);
  solarRootC = vec4f(0.0); solarRootD = vec4f(0.0);
  if (solarWorkScope == 3u && solarRootTarget < ${coordinates.length}u) {
    let sample = solarRootSample;
    solarRootSample += 1u;
    if (sample < 12u) { solarRootEvent = ${width * height}u + solarRootTarget * 24u + sample * 2u; }
  }
  let miss = -1.0;`);
    out = once(out, '  let tExit = min(maxT, shell.y);',
      '  let tExit = min(maxT, shell.y);\n  solarRootA = vec4f(tEnter, tExit, 0.0, 0.0);');
    out = once(out, '  var f = trace.x;',
      '  var f = trace.x;\n  solarRootA = vec4f(tEnter, tExit, t, f);\n  solarRootC = trace; solarRootD = trace;');
    out = once(out, '    let fNext = nextTrace.x;', `    let fNext = nextTrace.x;
    solarRootA = vec4f(tEnter, tExit, t, f);
    solarRootB = vec4f(tNext, fNext, stepT, rate);
    solarRootC = trace; solarRootD = nextTrace;
    solarRootFlags = select(0u, 1u, tNext == t) | select(0u, 2u, fNext == f)
      | select(0u, 4u, retryConservative);`);
    out = once(out, '      retryConservative = true;', '      retryConservative = true;\n      solarRootFlags |= 8u;');
    for (const [before, result, reason] of [
      ['if (!globalReliefEnabled()) { return miss; }', 'miss', 1],
      ['if (R < 0.5) { return miss; }', 'miss', 2],
      ['if (!(tEnter <= tExit)) { return miss; }', 'miss', 3],
      ['if (!(rdLen > 1.0e-12)) { return miss; }', 'miss', 4],
      ['    return t;', 't', 5], ['      return tNext;', 'tNext', 6], ['      return tHit;', 'tHit', 7],
      ['if (tNext >= tExit - 1.0e-12) { return miss; }', 'miss', 8], ['  return miss;', 'miss', 9],
    ]) out = once(out, before, before.replace(`return ${result};`, `return solarRootFinish(${result}, ${reason}u, solarWorkIterations);`));
    return out;
  });
  return source + `
var<private> solarRootTarget: u32;
var<private> solarRootSample: u32;
var<private> solarRootEvent: u32;
var<private> solarRootFlags: u32;
var<private> solarRootRo: vec4f;
var<private> solarRootRd: vec4f;
var<private> solarRootA: vec4f;
var<private> solarRootB: vec4f;
var<private> solarRootC: vec4f;
var<private> solarRootD: vec4f;
fn solarRootFinish(result: f32, reason: u32, iterations: u32) -> f32 {
  if (solarRootEvent != 0xffffffffu && solarRootEvent + 1u < arrayLength(&solarWorkRecords)) {
    solarWorkRecords[solarRootEvent] = SolarWorkRecord(bitcast<vec4u>(solarRootRo), bitcast<vec4u>(solarRootRd),
      bitcast<vec4u>(solarRootA), vec4u(1u, reason, iterations, bitcast<u32>(result)));
    solarWorkRecords[solarRootEvent + 1u] = SolarWorkRecord(bitcast<vec4u>(solarRootB), bitcast<vec4u>(solarRootC),
      bitcast<vec4u>(solarRootD), vec4u(1u, solarRootFlags, (solarRootEvent - ${width * height}u) / 2u % 12u, 0u));
  }
  return result;
}
`;
}
