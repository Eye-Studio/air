(function () {
  function getStageCatalog({ queryDispatch = 'lanes' } = {}) {
    if(!['lanes','pixel'].includes(queryDispatch))throw TypeError('Shadow query dispatch must be lanes or pixel');
    return ['direct-prepare','direct-shadow-prepare','direct-shadow-body','direct-shadow-character',
      'direct-shadow-reduce','direct-lighting','direct-solar-visibility','direct-solar-lighting','direct-compose']
      .map(name=>({id:name.replace(/-([a-z])/g,(_,c)=>c.toUpperCase()),file:name+'.wgsl',
        readonly:name==='direct-compose',workgroupsZ:queryDispatch==='lanes'&&/-body|-character/.test(name)?5:1}));
  }
  function executionStages(graph) {
    const catalog=graph?.manifest?.stageCatalog,ids=graph?.manifest?.executionStageIds;
    if(!Array.isArray(catalog)||!Array.isArray(ids)||!ids.length||ids.length>128)
      throw Error('Bounded shadow query schedule required');
    const map=new Map(catalog.map(stage=>[stage.id,stage]));
    if(map.size!==catalog.length)throw Error('Unique shadow query pipelines required');
    const stages=ids.map(id=>{if(typeof id!=='string'||!map.has(id))throw Error('Unknown shadow query stage');return {...map.get(id)};});
    if(new Set(ids).size!==catalog.length)throw Error('Unused shadow query pipeline');
    return stages;
  }
  function once(source, before, after) {
    if (!before || source.split(before).length !== 2) throw Error('Direct shadow query source boundary changed');
    return source.replace(before, after);
  }

  function createShadowQueryDirectTransport(graph, { queryDispatch = 'lanes', activeEmitters = false } = {}) {
    if(typeof activeEmitters!=='boolean')throw TypeError('Active emitter scheduling must be boolean');
    if(!['lanes','pixel'].includes(queryDispatch))throw TypeError('Shadow query dispatch must be lanes or pixel');
    const selector = window.EngineWgslModuleSelector;
    const range = selector?.functionRange;
    if (!range || graph?.manifest?.recordType !== 'DirectCompactPixel'
        || graph.manifest.bytesPerPixel !== 16 || graph.manifest.primaryWater !== false
        || graph.manifest.apertureSampleABI || graph.manifest.tileABI?.bytes !== 16)
      throw Error('Shadow queries require ordinary dry compact tiled Direct');
    const source = graph.files['direct-lighting.wgsl'];
    const lineLighting = source.includes('fn lineLightIrradiance(');
    const emitters = lineLighting ? 9 : 1;
    const emitterLimit = activeEmitters ? 'directShadowEmitterCount()' : `${emitters}u`;
    const declaration = `struct DirectShadowSample {
  origin: vec3f, state: u32,
  direction: vec3f, distance: f32,
}
struct DirectCompactPixel {
  color: vec3f, solarVisibility: f32,
  emitter: u32, factor: f32, sampleCount: u32, queryError: u32,
  visibility: array<f32, 9>,
  preparedEmitter: u32,
  samples: array<DirectShadowSample, 5>,
}`;
    const struct = source.match(/struct DirectCompactPixel\s*\{[^}]*\}/)?.[0];
    if (!struct) throw Error('Direct compact declaration missing');
    const rewritten = Object.fromEntries(Object.entries(graph.files).map(([file, code]) =>
      [file, once(code, struct, declaration)]));
    if(activeEmitters)for(const file of Object.keys(rewritten)){
      if(lineLighting&&!rewritten[file].includes('fn lineLightCount('))
        rewritten[file]+='\n'+range(source,'lineLightCount').text+'\n';
      rewritten[file]+=`\nfn directShadowEmitterCount()->u32 {
  let count = ${lineLighting?'lineLightCount()':'0'};
  if (count == 0 && !(u.playerLightPosIntensity.w > 0.001)) { return 0u; }
  return 1u + u32(clamp(count, 0, 8));
}\n`;
    }
    // The producer writes every consumed sample and the reducer writes every
    // consumed visibility. Do not clear their unused storage on each tile.
    rewritten['direct-prepare.wgsl'] = once(rewritten['direct-prepare.wgsl'],
      '  directStageRecords[recordIndex] = DirectCompactPixel(color, 1.0);',
      `  directStageRecords[recordIndex].color = color;
  directStageRecords[recordIndex].solarVisibility = 1.0;
  directStageRecords[recordIndex].emitter = 0u;
  directStageRecords[recordIndex].queryError = 0u;
  directStageRecords[recordIndex].preparedEmitter = 0u;`);
    const originalMain = range(rewritten['direct-lighting.wgsl'], 'directMain').text;
    const guard = originalMain.slice(0, originalMain.indexOf('  let baseUv ='));
    if (!guard.includes('arrayLength(&directStageRecords)')) throw Error('Direct capacity guard missing');
    const load = `  let baseUv = proScreenUv(pixel, dims);
  let hit = loadPrimaryHit(pixel);
  let camPos = uCamPos();
  let rd = proCameraRay(baseUv, vec2f(0.0), 0.0);
`;
    const primitive = range(source, 'headlampShadowBlocked').text;
    const boundary = '  if (characterShadowBlocked(ro, lightDir, distToLight - 0.02)) { return true; }';
    if (primitive.split(boundary).length !== 2) throw Error('Headlamp primitive boundary changed');
    const primitiveOnly = primitive.slice(0, primitive.indexOf(boundary)) + '  return false;\n}';
    const helper = primitiveOnly.replace('fn headlampShadowBlocked(', 'fn directShadowPrimitiveBlocked(') + `
// state: 0 inactive, 1 blocked, 2 body pending, 3 character pending, 4 clear.
fn directShadowStore(index:u32, lane:u32, pos:vec3f, normal:vec3f, lightPos:vec3f, kind:u32) {
  let delta = lightPos - pos;
  let distance = length(delta);
  if (kind >= 2u && distance <= 0.04) {
    directStageRecords[index].samples[lane].state = 4u;
    return;
  }
  let direction = delta / distance;
  let origin = shadowRayOrigin(pos, normal, direction);
  var state = select(2u, 3u, kind < 2u || kind == 3u);
  if ((kind == 0u || kind == 2u) && directShadowPrimitiveBlocked(origin, direction, distance)) { state = 1u; }
  directStageRecords[index].samples[lane] = DirectShadowSample(origin, state, direction, distance);
}
`;
    const headProducer = `  if (emitter == 0u) {
    if (!(u.playerLightPosIntensity.w > 0.001)) { return; }
    let pos = camPos + rd * hit.t;
    let lightPos = u.playerLightPosIntensity.xyz;
    let delta = lightPos - pos;
    let distance = length(delta);
    let pDiff = max(dot(hit.normal, delta / max(distance, 0.05)), 0.0);
    if (!(pDiff > 0.0001 && headlampSpotFactor(pos) > 0.0) || distance < 0.04) { return; }
    let direction = delta / distance;
    let radius = max(uHeadlampRadius(), 0.01);
    if (u.flags0.z < 0.5) {
      directStageRecords[recordIndex].sampleCount = 1u;
      directShadowStore(recordIndex, 0u, pos, hit.normal, lightPos, 0u);
    } else if (u.flags0.z < 2.5) {
      directStageRecords[recordIndex].sampleCount = 4u;
      let basis = diskBasis(direction);
      for (var i = 0u; i < 4u; i++) {
        let ds = diskSample(i32(i));
        let d = normalize(ds) * sqrt(length(ds));
        let lp = lightPos + (basis[0] * d.x + basis[1] * d.y) * radius;
        directShadowStore(recordIndex, i, pos, hit.normal, lp, 0u);
      }
    } else {
      let origin = shadowRayOrigin(pos, hit.normal, direction);
      let angular = radius / max(distance, radius + 0.0001);
      let spheres = headlampSphereVisibilityAnalytic(pos, origin, direction, distance, angular);
      let boxes = headlampBoxVisibilityAnalytic(pos, origin, direction, distance, angular);
      directStageRecords[recordIndex].factor = spheres * boxes;
      directStageRecords[recordIndex].sampleCount = 1u;
      directShadowStore(recordIndex, 0u, pos, hit.normal, lightPos, 1u);
    }
    return;
  }
`;
    const lineProducer = lineLighting ? `  let lightIndex = emitter - 1u;
  if (lightIndex >= u32(lineLightCount())) { return; }
  let light = lineLights[lightIndex];
  let a = light.p0Radius.xyz;
  let b = light.p1Emission.xyz;
  if (length(b - a) < 0.0001) { return; }
  let pos = camPos + rd * hit.t;
  let closest = closestPointOnLineSegment(pos, a, b);
  let delta = closest - pos;
  let distance = length(delta);
  if (distance < 0.04 || max(dot(hit.normal, delta / distance), 0.0) <= 0.0) { return; }
  if (u.flags0.z > 2.5) {
    var visibility = sphereLineLightVisibilityAnalytic(pos, a, b);
    if (visibility > 0.0) { visibility *= boxLineLightVisibilityAnalytic(pos, hit.normal, a, b, light.p0Radius.w); }
    directStageRecords[recordIndex].factor = visibility;
    if (visibility <= 0.0) { return; }
    directStageRecords[recordIndex].sampleCount = 5u;
    let positions = array<f32, 5>(0.05, 0.25, 0.50, 0.75, 0.95);
    for (var i = 0u; i < 5u; i++) { directShadowStore(recordIndex, i, pos, hit.normal, a + (b - a) * positions[i], 3u); }
  } else if (u.flags0.z > 1.5) {
    directStageRecords[recordIndex].sampleCount = 3u;
    let positions = array<f32, 3>(0.18, 0.50, 0.82);
    for (var i = 0u; i < 3u; i++) { directShadowStore(recordIndex, i, pos, hit.normal, a + (b - a) * positions[i], 2u); }
  } else {
    directStageRecords[recordIndex].sampleCount = 1u;
    directShadowStore(recordIndex, 0u, pos, hit.normal, closest, 2u);
  }
` : '';
    const producer = guard + `  let emitter = directStageRecords[recordIndex].emitter;
  directStageRecords[recordIndex].preparedEmitter = emitter + 1u;
  directStageRecords[recordIndex].factor = 1.0;
  directStageRecords[recordIndex].sampleCount = 0u;
  if (emitter >= ${emitterLimit}) { directStageRecords[recordIndex].queryError = 1u; return; }
${lineLighting ? '  if (lineLightCount() < 0 || lineLightCount() > 8) { directStageRecords[recordIndex].queryError = 1u; return; }\n' : ''}
` + load + `  if (hit.t < 0.0 || hit.isRing > 0.5 || hit.emission > 0.001 || u.flags0.y < 0.5) { return; }
` + headProducer + lineProducer + '}';
    const sampleGuard = guard + `  let lane = gid.z;
  if (directStageRecords[recordIndex].preparedEmitter != directStageRecords[recordIndex].emitter + 1u) { return; }
  if (lane >= directStageRecords[recordIndex].sampleCount || lane >= 5u) { return; }
  let sample = directStageRecords[recordIndex].samples[lane];
`;
    let body = sampleGuard + `  if (sample.state != 2u) { return; }
  let distance = intersectGravityBody(sample.origin, sample.direction);
  var state = select(3u, 4u, directStageRecords[recordIndex].emitter == 0u);
  if (distance > 0.015 && distance < sample.distance - 0.02) { state = 1u; }
  directStageRecords[recordIndex].samples[lane].state = state;
}`;
    let character = sampleGuard + `  if (sample.state != 3u) { return; }
  var state = select(4u, 2u, directStageRecords[recordIndex].emitter == 0u);
  if (characterShadowBlocked(sample.origin, sample.direction, sample.distance - 0.02)) { state = 1u; }
  directStageRecords[recordIndex].samples[lane].state = state;
}`;
    if(queryDispatch==='pixel') {
      // Keep each pixel's bounded samples together; the canonical query remains
      // one call in the module, with a storage-supplied dynamic trip count.
      const pixelGuard=guard+`  if (directStageRecords[recordIndex].preparedEmitter != directStageRecords[recordIndex].emitter + 1u) { return; }
  let count = min(directStageRecords[recordIndex].sampleCount, 5u);
  for (var lane = 0u; lane < count; lane++) {
  let sample = directStageRecords[recordIndex].samples[lane];
`;
      const groupSamples=(source,state)=>once(once(source,sampleGuard,pixelGuard),
        `if (sample.state != ${state}u) { return; }`, `if (sample.state != ${state}u) { continue; }`)
        .replace(/\n\}$/, '\n  }\n}');
      body=groupSamples(body,2);character=groupSamples(character,3);
    }
    const reduce = guard + `  let emitter = directStageRecords[recordIndex].emitter;
  if (emitter >= ${emitterLimit}) { directStageRecords[recordIndex].queryError = 1u; return; }
  let count = directStageRecords[recordIndex].sampleCount;
  var visibility = directStageRecords[recordIndex].factor;
  if (directStageRecords[recordIndex].preparedEmitter != emitter + 1u || count > 5u) {
    directStageRecords[recordIndex].queryError = 1u;
    directStageRecords[recordIndex].visibility[emitter] = 0.0;
    directStageRecords[recordIndex].emitter = emitter + 1u;
    directStageRecords[recordIndex].preparedEmitter = 0u;
    return;
  }
  if (count > 0u) {
    var sum = 0.0;
    for (var i = 0u; i < count; i++) {
      let state = directStageRecords[recordIndex].samples[i].state;
      if (state == 4u) { sum += 1.0; }
      else if (state != 1u) { directStageRecords[recordIndex].queryError = 1u; }
    }
    visibility *= sum / f32(count);
  }
  directStageRecords[recordIndex].visibility[emitter] = clamp(visibility, 0.0, 1.0);
  directStageRecords[recordIndex].emitter = emitter + 1u;
  directStageRecords[recordIndex].preparedEmitter = 0u;
}`;
    let lighting = rewritten['direct-lighting.wgsl'];
    lighting = once(lighting, range(lighting, 'headlampShadow').text,
      'fn headlampShadow(pos:vec3f, normal:vec3f)->f32 { return directStageRecords[directShadowRecord].visibility[0]; }');
    if (lineLighting) {
      const irradiance = range(lighting, 'lineLightIrradiance').text;
      const begin = irradiance.indexOf('  var visibility = 1.0;');
      const end = irradiance.indexOf('  // Projected emitter width');
      if (begin < 0 || end <= begin) throw Error('Line visibility boundary changed');
      lighting = once(lighting, irradiance, irradiance.slice(0, begin)
        + '  let visibility = directStageRecords[directShadowRecord].visibility[directShadowLight + 1u];\n\n'
        + irradiance.slice(end));
      const call = '    let irr = lineLightIrradiance(pos, normal, a, b, lampCol, physicalRadius, allowShadows);';
      lighting = once(lighting, call, '    directShadowLight = u32(i);\n' + call);
    }
    lighting = once(lighting, originalMain, once(originalMain,
      '  directStageRecords[recordIndex].color = shadeLocalInternal(camPos, rd, hit, 1.0, 1.0);',
      `  directShadowRecord = recordIndex;
  if (directStageRecords[recordIndex].emitter != ${emitterLimit} || directStageRecords[recordIndex].queryError != 0u) {
    directStageRecords[recordIndex].color = vec3f(0.0); return;
  }
  directStageRecords[recordIndex].color = shadeLocalInternal(camPos, rd, hit, 1.0, 1.0);`));
    lighting += '\nvar<private> directShadowRecord:u32;\nvar<private> directShadowLight:u32;\n';
    const files = {};
    const stage = (file, main, helpers = '') => {
      files[file] = selector.selectStageModuleSource(
        once(rewritten['direct-lighting.wgsl'], originalMain, main) + helpers, 'directMain');
    };
    files['direct-prepare.wgsl'] = rewritten['direct-prepare.wgsl'];
    stage('direct-shadow-prepare.wgsl', producer, helper);
    stage('direct-shadow-body.wgsl', body);
    stage('direct-shadow-character.wgsl', character);
    stage('direct-shadow-reduce.wgsl', reduce);
    files['direct-lighting.wgsl'] = selector.selectStageModuleSource(lighting, 'directMain');
    for (const file of ['direct-solar-visibility.wgsl', 'direct-solar-lighting.wgsl', 'direct-compose.wgsl']) files[file] = rewritten[file];
    const catalog = getStageCatalog({queryDispatch});
    if(Object.keys(files).join()!==catalog.map(stage=>stage.file).join())throw Error('Shadow query catalog mismatch');
    const emitterStages = ['directShadowPrepare', 'directShadowBody', 'directShadowCharacter', 'directShadowBody', 'directShadowReduce'];
    const executionStageIds = ['directPrepare', ...Array.from({ length: emitters }, () => emitterStages).flat(),
      'directLighting', 'directSolarVisibility', 'directSolarLighting', 'directCompose'];
    const sampleLayout = { size:32, stride:32, alignment:16, members:[
      {name:'origin',type:'vec3f',offset:0},{name:'state',type:'u32',offset:12},
      {name:'direction',type:'vec3f',offset:16},{name:'distance',type:'f32',offset:28},
    ] };
    const pixelLayout = { size:240, stride:240, alignment:16, members:[
      {name:'color',type:'vec3f',offset:0},{name:'solarVisibility',type:'f32',offset:12},
      {name:'emitter',type:'u32',offset:16},{name:'factor',type:'f32',offset:20},
      {name:'sampleCount',type:'u32',offset:24},{name:'queryError',type:'u32',offset:28},
      {name:'visibility',type:'array<f32,9>',offset:32},{name:'preparedEmitter',type:'u32',offset:68},
      {name:'samples',type:'array<DirectShadowSample,5>',offset:80},
    ] };
    return { ...graph, files, manifest: { ...graph.manifest, bytesPerPixel: 240,
      recordType: 'DirectCompactPixel', shadowQueries: { version: 1, emitters, samples: 5,
        ...(activeEmitters?{activeEmitters:true}:{}),
        ...(queryDispatch==='pixel'?{dispatch:'pixel'}:{}),
        sampleStride: 32, visibilityOffset: 32, samplesOffset: 80, errorOffset: 28 },
      layouts: {...graph.manifest.layouts,DirectShadowSample:sampleLayout,DirectCompactPixel:pixelLayout},
      stageOrder: executionStageIds.map(id=>id.slice('direct'.length).replace(/^./,c=>c.toLowerCase())),
      stages: Object.keys(files), stageCatalog: catalog, executionStageIds,
      memoryExamples: graph.manifest.memoryExamples.map(({ width, height }) => ({ width, height,
        bytes: width * height * 240, MiB: width * height * 240 / 1048576 })),
      execution: 'Tile-major prepare; per-emitter producer -> body -> character -> body -> reduce; local -> solar visibility -> solar color -> compose. Immutable scene/view; five reusable query lanes.',
    } };
  }
  function dispatchMask(graph, demand) {
    const queries=graph?.manifest?.shadowQueries;
    if(queries?.activeEmitters!==true||![1,9].includes(queries.emitters))throw Error('Active emitter graph required');
    const raw=demand?.lineCount;
    const count=Math.trunc(Math.fround(Math.fround(raw)+.5));
    if(!Number.isFinite(raw)||count<0||count>8||queries.emitters===1&&count!==0)
      throw RangeError('Packed local light count');
    if(!Number.isFinite(demand?.headlampIntensity))throw RangeError('Packed headlamp intensity');
    if(!Number.isFinite(demand?.shadowMode))throw RangeError('Packed local shadow mode');
    const headlamp=Math.fround(demand.headlampIntensity)>Math.fround(.001);
    const mode=Math.fround(demand.shadowMode);
    const stages=executionStages(graph),active=count===0&&!headlamp?0:1+count;
    if(stages.length!==5+queries.emitters*5)throw Error('Active emitter schedule changed');
    return stages.map((_,i)=>{
      if(i===0||i>queries.emitters*5)return true;
      const emitter=Math.floor((i-1)/5),phase=(i-1)%5;
      if(emitter>=active)return false;
      // Headlamp starts character-pending; line queries finish at character.
      // Analytic lines start character-pending too. These body dispatches
      // cannot encounter state 2 and therefore cannot write any sample.
      if(phase===1&&(emitter===0||mode>2.5))return false;
      if(phase===3&&emitter>0)return false;
      return true;
    });
  }
  function dispatchDepths(graph,demand){
    dispatchMask(graph,demand);
    if(!Number.isFinite(demand?.shadowMode))throw RangeError('Packed local shadow mode');
    const mode=Math.fround(demand.shadowMode),count=Math.trunc(Math.fround(Math.fround(demand.lineCount)+.5));
    const headlamp=Math.fround(demand.headlampIntensity)>Math.fround(.001);
    const headlampDepth=headlamp&&mode>=.5&&mode<2.5?4:1;
    const lineDepth=count>0?(mode>2.5?5:mode>1.5?3:1):1;
    const depth=Math.max(headlampDepth,lineDepth);
    return executionStages(graph).map(stage=>stage.workgroupsZ===5?depth:1);
  }
  window.EngineDirectShadowQueryBuilder = { createShadowQueryDirectTransport, getStageCatalog, executionStages, dispatchMask, dispatchDepths };
})();
