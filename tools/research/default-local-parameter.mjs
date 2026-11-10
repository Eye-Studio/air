import {boundDefaultLocalRelief} from './default-local-segment.mjs';

const once = (source,before,after) => {
  if (!before || source.split(before).length!==2)
    throw Error('Default local parameter source boundary changed');
  return source.replace(before,after);
};

// Reuse the qualified call-site/step rewrite, then eliminate invocation-private
// mutable state. There is still exactly one body algorithm and one marcher.
export function parameterizeDefaultLocalRelief(graph,options={}) {
  const stages=['prepare','lighting','solarVisibility','solarLighting','compose'];
  const files=['direct-prepare.wgsl','direct-lighting.wgsl','direct-solar-visibility.wgsl',
    'direct-solar-lighting.wgsl','direct-compose.wgsl'];
  if (graph?.manifest?.entryPoint!=='directMain'
      || JSON.stringify(graph.manifest.stageOrder)!==JSON.stringify(stages)
      || JSON.stringify(graph.manifest.stages)!==JSON.stringify(files)
      || JSON.stringify(Object.keys(graph.files??{}).sort())!==JSON.stringify([...files].sort()))
    throw Error('Default local parameter requires the ordinary five-stage graph');
  const bounded=boundDefaultLocalRelief(graph,options),file='direct-lighting.wgsl';
  let source=bounded.files[file];
  source=once(source,
    'fn intersectGlobalReliefDistance(ro: vec3f, rd: vec3f, minT: f32, maxT: f32)',
    'fn intersectGlobalReliefDistance(ro: vec3f, rd: vec3f, minT: f32, maxT: f32, stopT: f32)');
  for (const t of ['tEnter','tNext']) source=once(source,
    `defaultLocalSegmentEnabled && ${t} >= defaultLocalSegmentEnd`,
    `stopT < 1.0e12 && ${t} >= stopT`);
  source=once(source,'fn intersectGravityBodyDistanceHit(ro: vec3f, rd: vec3f)',
    'fn intersectGravityBodyDistanceHit(ro: vec3f, rd: vec3f, stopT: f32)');
  source=once(source,'intersectGlobalReliefDistance(ro, rd, 0.01, 1.0e12)',
    'intersectGlobalReliefDistance(ro, rd, 0.01, 1.0e12, stopT)');
  source=once(source,'return intersectGravityBodyDistanceHit(ro, rd).t;',
    'return intersectGravityBodyDistanceHit(ro, rd, 1.0e12).t;');
  const state=`var<private> defaultLocalSegmentEnabled: bool;
var<private> defaultLocalSegmentEnd: f32;
`;
  source=once(source,state,'');
  const wrapper=options.functionRange(source,'defaultLocalSegmentRoot').text;
  source=once(source,wrapper,`fn defaultLocalSegmentRoot(ro: vec3f, rd: vec3f, end: f32) -> f32 {
  return intersectGravityBodyDistanceHit(ro, rd, end).t;
}`);
  if (/\bdefaultLocalSegment(?:Enabled|End)\b/.test(source))
    throw Error('Default local parameter retained mutable segment state');
  return {...bounded,files:{...bounded.files,[file]:source},
    manifest:{...bounded.manifest,localReliefSegment:{version:2,naturalSteps:true,defaultGraph:true,parameterized:true}}};
}
