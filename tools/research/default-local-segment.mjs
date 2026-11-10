const replaceOnce = (source, before, after) => {
  if (!before || source.split(before).length !== 2)
    throw Error('Default local segment source boundary changed');
  return source.replace(before, after);
};

// Qualify against the ordinary five-stage renderer, not the query-graph prototype.
// Keep the original march endpoints so root interpolation and retries are intact.
export function boundDefaultLocalRelief(graph, {functionRange} = {}) {
  const file = 'direct-lighting.wgsl', source = graph?.files?.[file];
  if (typeof functionRange !== 'function' || typeof source !== 'string'
      || graph.manifest?.bytesPerPixel !== 16 || graph.manifest?.primaryWater !== false
      || graph.manifest.stageCatalog || graph.manifest.localReliefSegment
      || /\bdefaultLocalSegment\w*\b/.test(source))
    throw Error('Default local segment requires ordinary dry Direct');
  const get = name => {
    const text = functionRange(source, name)?.text;
    if (!text || source.split(text).length !== 2)
      throw Error('Default local segment function missing: ' + name);
    return text;
  };
  const march = get('intersectGlobalReliefDistance');
  const distanceBody = get('intersectGravityBodyDistanceHit');
  if (!distanceBody.includes('intersectGlobalReliefDistance(ro, rd, 0.01, 1.0e12)')
      || !march.includes('let tExit = min(maxT, shell.y);')
      || !march.includes('var tNext = min(t + stepT, tExit);')
      || !march.includes('tHit = clamp(tHit, tEnter, tExit);')
      || !march.includes('if (tNext >= tExit - 1.0e-12) { return miss; }'))
    throw Error('Default local segment requires canonical relief distance root');
  let changed = replaceOnce(march, '  let rdLen = length(rd);',
    '  if (defaultLocalSegmentEnabled && tEnter >= defaultLocalSegmentEnd) { return miss; }\n  let rdLen = length(rd);');
  changed = replaceOnce(changed, '    t = tNext;',
    '    if (defaultLocalSegmentEnabled && tNext >= defaultLocalSegmentEnd) { return miss; }\n    t = tNext;');
  let result = replaceOnce(source, march, changed);
  const replacements = [
    ['headlampShadowBlocked', 'ro, lightDir', 'distToLight'],
    ['headlampShadow', 'ro, lightDir', 'distToLight'],
  ];
  if (source.includes('fn lineLightSampleVisibility('))
    replacements.push(['lineLightSampleVisibility', 'ro, dir', 'distToLight']);
  for (const [name, args, end] of replacements) {
    const original = functionRange(result, name)?.text;
    if (!original) throw Error('Default local segment caller missing: ' + name);
    result = replaceOnce(result, original, replaceOnce(original,
      `intersectGravityBody(${args})`, `defaultLocalSegmentRoot(${args}, ${end} - 0.02)`));
  }
  result += `
var<private> defaultLocalSegmentEnabled: bool;
var<private> defaultLocalSegmentEnd: f32;
fn defaultLocalSegmentRoot(ro: vec3f, rd: vec3f, end: f32) -> f32 {
  defaultLocalSegmentEnabled = true;
  defaultLocalSegmentEnd = end;
  let root = intersectGravityBody(ro, rd);
  defaultLocalSegmentEnabled = false;
  return root;
}
`;
  return {...graph, files:{...graph.files,[file]:result},
    manifest:{...graph.manifest,localReliefSegment:{version:1,naturalSteps:true,defaultGraph:true}}};
}
