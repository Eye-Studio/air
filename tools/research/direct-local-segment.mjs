const bodyFiles = Object.freeze(['direct-sky-view-body.wgsl','direct-sky-sun-body.wgsl',
  'direct-shadow-body.wgsl','direct-sun-shadow-body.wgsl','direct-solar-air-body.wgsl']);
const once = (source, before, after) => {
  if (typeof source !== 'string' || source.split(before).length !== 2)
    throw Error('Direct local segment source policy changed');
  return source.replace(before, after);
};

/** Explicit experiment, not imported by runtime factories. Keep the canonical
 * march endpoints: clamping a final step can change its interpolated root.
 * Stop only after all canonical hit tests on the first step past the light.
 */
export function boundDirectLocalReliefQueries(graph, {functionRange} = {}) {
  if (typeof functionRange !== 'function' || graph?.manifest?.queryPhasePruning?.version !== 1
      || graph.manifest.queryStorageInitialization?.version !== 1 || graph.manifest.localReliefSegment)
    throw Error('Direct local segment requires the qualified phase graph');
  const source = graph.files?.[bodyFiles[0]];
  if (typeof source !== 'string' || bodyFiles.some(file => graph.files[file] !== source)
      || /\bdirectLocalSegment\w*\b/.test(source))
    throw Error('Direct local segment body aliases changed');
  const get = name => {
    const text = functionRange(source, name)?.text;
    if (typeof text !== 'string' || source.split(text).length !== 2)
      throw Error('Direct local segment function policy changed: ' + name);
    return text;
  };
  const march = get('intersectGlobalReliefDistance'), entry = get('directMain');
  const body = get('intersectGravityBodyDistanceHit');
  const localStart = entry.indexOf('  if (directStageRecords[recordIndex].skyActive == 2u) {');
  const localEnd = entry.indexOf('  } else if',localStart);
  const local = entry.slice(localStart,localEnd);
  if (!body.includes('intersectGlobalReliefDistance(ro, rd, 0.01, 1.0e12)')
      || !entry.includes('let sample = directLocalLoad(recordIndex, lane);')
      || !entry.includes('distance < sample.distance - 0.02')
      || localStart < 0 || localEnd <= localStart
      || !local.includes('skyQueries[lane].state != 2u) { return; }')
      || !march.includes('let tExit = min(maxT, shell.y);')
      || !march.includes('tHit = clamp(tHit, tEnter, tExit);'))
    throw Error('Direct local segment query contract changed');
  const boundedMarch = once(once(march, '  let rdLen = length(rd);',
    '  if (directLocalSegmentEnabled && tEnter >= directLocalSegmentEnd) { return miss; }\n  let rdLen = length(rd);'),
    '    t = tNext;', '    if (directLocalSegmentEnabled && tNext >= directLocalSegmentEnd) { return miss; }\n    t = tNext;');
  // Invalid/inactive Sky and Sun lanes still return through the original guards
  // before this point. Never read local-only maximum distances for those rows.
  const boundedEntry = once(entry, '  let root = intersectGravityBody(origin, direction);',
    `  directLocalSegmentEnabled = directStageRecords[recordIndex].skyActive == 2u;
  directLocalSegmentEnd = 1.0e12;
  if (directLocalSegmentEnabled) {
    directLocalSegmentEnd = directLocalLoad(recordIndex, lane).distance - 0.02;
  }
  let root = intersectGravityBody(origin, direction);`);
  const declarations = '\nvar<private> directLocalSegmentEnabled:bool;\nvar<private> directLocalSegmentEnd:f32;\n';
  const bounded = once(once(source, march, boundedMarch), entry, boundedEntry) + declarations;
  return {...graph, files:{...graph.files,...Object.fromEntries(bodyFiles.map(file=>[file,bounded]))},
    manifest:{...graph.manifest,localReliefSegment:Object.freeze({version:1,naturalSteps:true})}};
}
