import {buildDiagnosticPointSkyRayGraph} from './point-sky-ray-query-graph.mjs';
import {createPhaseFactoredSkyConsumerWGSL} from './phase-factored-sky-field.mjs';
import {assembleBodyQueryModule} from './body-query-stage.mjs';

const prefix = value => 'skyRef-'+value;
const entryPoint = 'indirectSkyReferenceInspectMain';

/** Four independent rays through the existing exact diagnostic graph. No host activation. */
export function buildIndirectSkyReference({canonical,selector,sceneLayout} = {}) {
  if (typeof canonical !== 'string' || !selector?.functionRange || !selector?.maskStageComments
    || !selector?.selectStageModuleSource || !Array.isArray(sceneLayout?.entries))
    throw TypeError('Canonical source, selector and G0 scene layout descriptor required');
  if (/\b(?:indirectSkyReference\w*|IndirectSkyReference\w*)\b/.test(selector.maskStageComments(canonical)))
    throw Error('Indirect sky reference namespace collision');
  const original = buildDiagnosticPointSkyRayGraph({canonical,selector,sceneLayout});
  const graph = structuredClone(original);
  for (const stage of graph.stages) {
    stage.id = prefix(stage.id);
    stage.resources = Object.fromEntries(Object.entries(stage.resources).map(([key,role])=>
      [key,key.startsWith('0:') ? `scene:${key.slice(2)}` : prefix(role)]));
  }

  const consumer = createPhaseFactoredSkyConsumerWGSL({canonical,...selector});
  const phase = selector.functionRange(consumer,'diffuseSkyPhaseCoefficient').text;
  const first = original.stages.find(s=>s.id==='firstGather');
  const firstEntry = selector.functionRange(first.code,first.entryPoint).text;
  const start = firstEntry.indexOf('  if (node >= arrayLength(&inputRays)) { return; }');
  const last = '  let rd = normalize(inputDirection / directionScale);';
  const end = firstEntry.indexOf(last,start);
  if (start < 0 || end < start || firstEntry.split(last).length !== 2)
    throw Error('Diagnostic ray normalization source drift');
  const read = firstEntry.slice(start,end+last.length);
  const finite = selector.functionRange(first.code,'pointSkyFinite').text;
  const entry = `
struct DiagnosticPointSkyRay { origin: vec4f, direction: vec4f, }
@group(1) @binding(10) var<storage,read> inputRays:array<DiagnosticPointSkyRay>;
@group(1) @binding(11) var<storage,read_write> indirectSkyReferenceRadiance:array<vec4f>;
@group(1) @binding(12) var indirectSkyReferenceOutput:texture_2d<f32>;
${finite}
${phase}
@compute @workgroup_size(64,1,1)
fn ${entryPoint}(@builtin(global_invocation_id) gid:vec3u) {
  if (gid.y != 0u || gid.z != 0u || gid.x >= 4u) { return; }
  let node = gid.x;
  if (node >= arrayLength(&indirectSkyReferenceRadiance)
    || any(textureDimensions(indirectSkyReferenceOutput,0) != vec2u(2u,2u))) { return; }
${read}
  let value = textureLoad(indirectSkyReferenceOutput,vec2i(i32(node % 2u),i32(node / 2u)),0);
  if (value.a != 1.0 || !pointSkyFinite(value.rgb)) { return; }
  let radiance = value.rgb * diffuseSkyPhaseCoefficient(rd);
  if (!pointSkyFinite(radiance)) { return; }
  indirectSkyReferenceRadiance[node] = vec4f(radiance,1.0);
}
`;
  const inspection = {id:'skyRef-inspect',...assembleBodyQueryModule(canonical,selector,
    [sceneLayout,{entries:[
      {binding:10,visibility:4,buffer:{type:'read-only-storage',minBindingSize:128}},
      {binding:11,visibility:4,buffer:{type:'storage',minBindingSize:64}},
      {binding:12,visibility:4,texture:{sampleType:'unfilterable-float',viewDimension:'2d'}},
    ]},{entries:[]}],entry,entryPoint,[])};
  if (selector.functionRange(inspection.code,'diffuseSkyPhaseCoefficient').text !== phase
    || selector.functionRange(inspection.code,'pointSkyFinite').text !== finite)
    throw Error('Sky inspection dependency changed');
  if (/\b(?:intersectGravityBody|traceScene\w*|integrate\w*Atmosphere\w*)\s*\(/.test(selector.maskStageComments(inspection.code)))
    throw Error('Unexpected sky inspection traversal/integral');
  inspection.resources = Object.fromEntries(inspection.bindGroups.flatMap((g,i)=>g.entries.map(e=>
    [`${i}:${e.binding}`,i===0 ? `scene:${e.binding}` :
      ({10:'skyRef-diagnosticRays',11:'skyRef-radiance',12:'skyRef-output'})[e.binding]])));
  graph.stages.push(inspection);
  for (const stage of graph.stages) {
    const entries = stage.bindGroups.flatMap(g=>g.entries);
    stage.storageBuffers = entries.filter(e=>e.buffer && e.buffer.type!=='uniform').length;
    stage.storageTextures = entries.filter(e=>e.storageTexture).length;
    if (stage.storageBuffers>8 || stage.storageTextures>6 || Object.values(stage.resources).some(v=>!v))
      throw Error('Sky reference resource budget/mapping');
  }
  const resources = Object.fromEntries(Object.entries(original.manifest.resources)
    .filter(([name])=>!['scene','terrain','relief'].includes(name))
    .map(([name,descriptor])=>[prefix(name),structuredClone(descriptor)]));
  for (const stage of graph.stages) for (const e of stage.bindGroups[0].entries)
    resources[`scene:${e.binding}`] = {group:0,binding:e.binding,immutable:true,layoutEntry:structuredClone(e),
      semantics:'Same current immutable canonical G0 scene/camera/Sun snapshot as the indirect graph'};
  Object.assign(resources['skyRef-diagnosticRays'],{count:4,bytes:128});
  Object.assign(resources['skyRef-config'],{group:1,binding:13,immutable:true});
  Object.assign(resources['skyRef-output'],{size:[2,2]});
  resources['skyRef-radiance'] = {group:1,binding:11,count:4,bytes:64,stride:16,
    representation:'linear HDR RGB radiance; completion alpha 1; rejected lanes leave poison unchanged'};
  graph.manifest = {...graph.manifest,resources,
    order:graph.stages.map(s=>s.id),size:[2,2],lanes:4,maxNodes:4,
    stageBindings:Object.fromEntries(graph.stages.map(s=>[s.id,s.bindGroups.flatMap((g,i)=>g.entries.map(e=>
      ({group:i,binding:e.binding,resource:s.resources[`${i}:${e.binding}`]})))])),
    dependencies:{...Object.fromEntries(Object.entries(original.manifest.dependencies)
      .map(([id,deps])=>[prefix(id),deps.map(prefix)])),'skyRef-inspect':['skyRef-resolve']},
    dispatch:{...Object.fromEntries(Object.entries(original.manifest.dispatch).map(([id,d])=>[prefix(id),d])),
      'skyRef-inspect':'ceil(nodes/64)'},
    dispatchWorkgroups:Object.fromEntries(graph.stages.map(s=>[s.id,[1,1,1]])),
    rootPipelineReuse:original.manifest.rootPipelineReuse.map(prefix),
    queries:{stride:32,originOffset:0,directionOffset:16,resultStride:4,readyStride:4,admissionBytes:16,
      firstCount:4,volumeCount:48,viewport:[2,2]},
    hostRequirements:[...original.manifest.hostRequirements,
      'Fixed 2x2/four-lane graph: first admission count 4, volume admission count 48; viewport 2x2, same nonzero tag.',
      'Bind one immutable 128B ray packet and real 64B config through all six stages, with the same current G0/Sun snapshot.',
      'NaN-poison phase-free output INCLUDING alpha and F32 radiance before every execution; alpha 1 is completion, not RGB energy.',
      'Queue-fence all borrowed scene, config, rays and scratch until inspection/readback complete; never use production geometry reuse.'],
    activation:'diagnostic-only source graph; no GPU numeric, visual, frontend or performance acceptance',
  };
  return graph;
}
