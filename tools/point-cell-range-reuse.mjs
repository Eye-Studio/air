// Research only. Immutable node reductions may be reused within ONE root.
const PINS = Object.freeze({ pointFusionLocalTrace: 0x585113d0,
  globalReliefTraceSample: 0x7b0f62b6, intersectGlobalReliefDistance: 0xc33cc4b1 });
function once(text, from, to) {
  if (text.split(from).length !== 2) throw Error('Cell range rewrite boundary drift');
  return text.replace(from, to);
}
export function reusePointCellRanges(source, functionRange) {
  if (typeof source !== 'string' || typeof functionRange !== 'function'
    || !source.includes('// pointParentElision:exact-weight-one\n')
    || source.includes('PointCellRangeReuse')) throw Error('Fresh fused single-point source required');
  const replacements = Object.entries(PINS).map(([name, pin]) => {
    const range = functionRange(source, name);
    if (!range || source.slice(range.start, range.end) !== range.text) throw Error('Cell range function drift');
    let hash = 2166136261;
    for (const c of range.text) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619) >>> 0;
    if (hash !== pin) throw Error('Cell range source pin differs: ' + name);
    let text = range.text;
    if (name === 'pointFusionLocalTrace') {
      text = once(text, 'coordinate: vec2f) -> vec3f {',
        'coordinate: vec2f, cell: ptr<function,PointCellRangeReuse>) -> vec3f {');
      const begin = text.indexOf('  for (var y = 0u; y < 4u; y++) {');
      const end = text.indexOf('  // Bilinear derivatives', begin);
      if (begin < 0 || end < 0) throw Error('Cell range reduction loop missing');
      const loop = text.slice(begin, end);
      text = text.slice(0, begin) + `  let key = vec3u(d, first.x, first.y);
  if ((*cell).valid == 1u && all((*cell).key == key)) {
    dx = (*cell).dx; dy = (*cell).dy; heights = (*cell).heights;
  } else {
${loop}    (*cell).key = key;
    (*cell).dx = dx; (*cell).dy = dy; (*cell).heights = heights;
    (*cell).valid = 1u;
  }
` + text.slice(end);
    } else if (name === 'globalReliefTraceSample') {
      text = once(text, 'tangentSpeed: f32) -> vec4f {',
        'tangentSpeed: f32, cell: ptr<function,PointCellRangeReuse>) -> vec4f {');
      text = once(text, '* length(rd), frame, coordinate);', '* length(rd), frame, coordinate, cell);');
    } else {
      text = once(text, '  if (!(rdLen > 1.0e-12)) { return miss; }',
        '  if (!(rdLen > 1.0e-12)) { return miss; }\n  var cell: PointCellRangeReuse;');
      for (const position of ['ro + rd * t', 'ro + rd * tNext']) {
        text = once(text, `globalReliefTraceSample(${position}, rd, tangentSpeed)`,
          `globalReliefTraceSample(${position}, rd, tangentSpeed, &cell)`);
      }
    }
    return { ...range, replacement: text };
  });
  for (const r of replacements.sort((a, b) => b.start - a.start)) {
    source = source.slice(0, r.start) + r.replacement + source.slice(r.end);
  }
  return `struct PointCellRangeReuse {
  key: vec3u, valid: u32, dx: vec2f, dy: vec2f, heights: vec2f,
}
` + source;
}
