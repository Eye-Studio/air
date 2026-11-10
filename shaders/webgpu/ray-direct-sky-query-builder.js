(function () {
  const names=['direct-prepare','direct-sky-view-body','direct-sky-sun-prepare','direct-sky-sun-body',
    'direct-sky-resolve','direct-lighting','direct-solar-visibility','direct-solar-lighting','direct-compose'];
  function getStageCatalog() {
    return names.map(name=>({id:name.replace(/-([a-z])/g,(_,c)=>c.toUpperCase()),file:name+'.wgsl',
      readonly:name==='direct-compose',workgroupsZ:name==='direct-sky-sun-body'?13:1}));
  }
  function once(source,before,after) {
    if(!before||source.split(before).length!==2)throw Error('Direct sky query source boundary changed');
    return source.replace(before,after);
  }
  function createSkyQueryDirectTransport(graph) {
    const selector=window.EngineWgslModuleSelector,range=selector?.functionRange;
    if(!range||graph?.manifest?.recordType!=='DirectCompactPixel'||graph.manifest.bytesPerPixel!==16
      ||graph.manifest.primaryWater!==false||graph.manifest.apertureSampleABI||graph.manifest.tileABI?.bytes!==16)
      throw Error('Sky queries require ordinary dry compact tiled Direct');
    const prepare=graph.files['direct-prepare.wgsl'];
    const sky=range(prepare,'getPrimarySkyColorFromProMiss').text;
    const cloud=range(prepare,'integrateClouds').text.replace(/\s+/g,'');
    if(cloud!=='fnintegrateClouds(rd:vec3f,maxDist:f32)->vec4f{returnvec4f(0.0);}')
      throw Error('Sky query cloud transport is not supported');
    const atmosphere=range(prepare,'integrateAtmosphereSegment').text;
    const optical=range(prepare,'opticalDepthToSun').text;
    const viewBlock=`  var bodyBlockRay = -1.0;
  if (uGravityBodyRadius() <= 1.0) {
    bodyBlockRay = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);
  }`;
    const clipBlock=`  if (traceBody) {
    let bodyHit = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);
    if (bodyHit > 0.0) {
      pathEnd = min(pathEnd, bodyHit);
    }
  }`;
    const queryBlock=`  let up = normalize(pos - uBodyCenter());
  let blocked = intersectGravityBody(pos + up * SURFACE_RAY_BIAS, sunDir);`;
    if(!sky.includes('integrateAtmosphereSegment(rd, bodyBlockRay, false)'))
      throw Error('Scalar primary sky clipping policy required');
    once(sky,viewBlock,'');once(atmosphere,clipBlock,'');once(optical,queryBlock,'');
    for(const source of [sky,atmosphere]){
      once(source,'  let sunDir = normalize(u.sunDirIntensity.xyz);','');
      once(source,'  let localUp = normalize(uCamPos() - uBodyCenter());','');
    }
    const scatterSamples=`  for (var i = 0; i < 12; i = i + 1) {
    let fi = (f32(i) + 0.5) / 12.0;
    let samplePos = uCamPos() + rd * (pathStart + path * fi);`;
    once(atmosphere,scatterSamples,'');
    if(sky.split('if (u.atmosphereParams.z > 0.5)').length!==3
      ||sky.split('if (u.atmosphereParams.z < 0.5)').length!==2)
      throw Error('Primary sky atmosphere enable policy changed');
    const declaration=`struct DirectSkyQuery {
  origin: vec3f, root: f32,
  position: vec3f, state: u32,
}
struct DirectCompactPixel {
  color: vec3f, solarVisibility: f32,
  skyViewRoot: f32, skyViewReady: u32, skyPhase: u32, skyActive: u32,
  skyError: u32, skyExpected: u32,
  skyQueries: array<DirectSkyQuery, 13>,
}`;
    const oldStruct=prepare.match(/struct DirectCompactPixel\s*\{[^}]*\}/)?.[0];
    if(!oldStruct)throw Error('Direct compact declaration missing');
    const rewritten=Object.fromEntries(Object.entries(graph.files).map(([file,code])=>[file,once(code,oldStruct,declaration)]));
    const originalMain=range(rewritten['direct-prepare.wgsl'],'directMain').text;
    const loadEnd=originalMain.indexOf('  var color =');
    const guardEnd=originalMain.indexOf('  let baseUv =');
    if(loadEnd<0||guardEnd<0||!originalMain.slice(0,guardEnd).includes('arrayLength(&directStageRecords)'))
      throw Error('Direct prepare guard/load policy changed');
    const guard=originalMain.slice(0,guardEnd),load=originalMain.slice(guardEnd,loadEnd);
    once(originalMain,'  let baseUv = proScreenUv(pixel, dims);','');
    once(originalMain,'  let rd = proCameraRay(baseUv, vec2f(0.0), 0.0);','');
    once(originalMain,'  if (hit.t < 0.0) { color = getPrimarySkyColorFromProMiss(rd); }','');
    let init=once(originalMain,'getPrimarySkyColorFromProMiss(rd)','vec3f(0.0)');
    init=once(init,'  directStageRecords[recordIndex] = DirectCompactPixel(color, 1.0);',
      `  let skyRequested = select(0u, 1u, hit.t < 0.0);
  let viewPending = skyRequested == 1u && uGravityBodyRadius() <= 1.0;
  directStageRecords[recordIndex] = DirectCompactPixel(color, 1.0,
    -1.0, select(2u, 1u, viewPending), 0u, skyRequested, 0u, 0u, array<DirectSkyQuery, 13>());
  if (viewPending) {
    let localUp = normalize(uCamPos() - uBodyCenter());
    directStageRecords[recordIndex].skyQueries[0].origin = uCamPos() + localUp * SURFACE_RAY_BIAS;
  }`);
    const body=guard+`  if (directStageRecords[recordIndex].skyActive == 0u) { return; }
  let phase = directStageRecords[recordIndex].skyPhase;
  let lane = gid.z;
  var origin = vec3f(0.0);
  var direction = vec3f(0.0);
  if (phase == 0u) {
    if (lane != 0u || directStageRecords[recordIndex].skyViewReady != 1u) { return; }
    origin = directStageRecords[recordIndex].skyQueries[0].origin;
    direction = proCameraRay(proScreenUv(pixel, dims), vec2f(0.0), 0.0);
  } else if (phase == 1u) {
    if (lane >= 13u || directStageRecords[recordIndex].skyQueries[lane].state != 1u) { return; }
    origin = directStageRecords[recordIndex].skyQueries[lane].origin;
    direction = normalize(u.sunDirIntensity.xyz);
  } else { return; }
  let root = intersectGravityBody(origin, direction);
  let ready = select(4u, 2u, abs(root) <= 3.402823e38);
  if (phase == 0u) {
    directStageRecords[recordIndex].skyViewRoot = root;
    directStageRecords[recordIndex].skyViewReady = ready;
  } else {
    directStageRecords[recordIndex].skyQueries[lane].root = root;
    directStageRecords[recordIndex].skyQueries[lane].state = ready;
  }
}`;
    const prefixStart=atmosphere.indexOf('{')+1,prefixEnd=atmosphere.indexOf('  let betaR =');
    if(prefixEnd<0)throw Error('Atmosphere segment prefix missing');
    const prefix=once(atmosphere.slice(prefixStart,prefixEnd),clipBlock,'')
      .replaceAll('return vec4f(0.0);','return;')
      .replaceAll('return AtmosphereTransport(vec3f(0.0), vec3f(1.0));','return;');
    const helpers=`
fn directSkyStoreSolar(index:u32, lane:u32, pos:vec3f) {
  let up = normalize(pos - uBodyCenter());
  directStageRecords[index].skyQueries[lane] = DirectSkyQuery(
    pos + up * SURFACE_RAY_BIAS, 0.0, pos, 1u);
}
fn directSkyPrepareScatter(index:u32, rd:vec3f, maxDist:f32) {
${prefix}
  for (var i = 0; i < 12; i = i + 1) {
    let fi = (f32(i) + 0.5) / 12.0;
    let samplePos = uCamPos() + rd * (pathStart + path * fi);
    directSkyStoreSolar(index, u32(i) + 1u, samplePos);
  }
  directStageRecords[index].skyExpected |= 8190u;
}
`;
    const sunPrepare=guard+load+`  if (directStageRecords[recordIndex].skyActive == 0u) { return; }
  if (directStageRecords[recordIndex].skyPhase != 0u || directStageRecords[recordIndex].skyViewReady != 2u) {
    directStageRecords[recordIndex].skyError = 1u; return;
  }
  directStageRecords[recordIndex].skyPhase = 1u;
  directStageRecords[recordIndex].skyExpected = 0u;
  for (var i = 0u; i < 13u; i++) { directStageRecords[recordIndex].skyQueries[i] = DirectSkyQuery(); }
  if (u.atmosphereParams.z > 0.5) {
    let localUp = normalize(uCamPos() - uBodyCenter());
    directSkyStoreSolar(recordIndex, 0u, uCamPos() + localUp * SURFACE_RAY_BIAS);
    directStageRecords[recordIndex].skyExpected = 1u;
  }
  directSkyPrepareScatter(recordIndex, rd, directStageRecords[recordIndex].skyViewRoot);
}`;
    let resolve=rewritten['direct-prepare.wgsl'];
    resolve=once(resolve,sky,once(sky,viewBlock,'  let bodyBlockRay = directStageRecords[directSkyRecord].skyViewRoot;'));
    const scatterCall='opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight)';
    resolve=once(resolve,atmosphere,once(once(atmosphere,clipBlock,''),scatterCall,
      'opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight, u32(i) + 1u)'));
    resolve=once(resolve,
      'opticalDepthToSun(uCamPos() + localUp * SURFACE_RAY_BIAS, sunDir, atmosphereRadiusForSun, scaleHeightForSun)',
      'opticalDepthToSun(uCamPos() + localUp * SURFACE_RAY_BIAS, sunDir, atmosphereRadiusForSun, scaleHeightForSun, 0u)');
    const opticalSignature='fn opticalDepthToSun(pos: vec3f, sunDir: vec3f, atmosphereRadius: f32, scaleHeight: f32) -> f32';
    const cachedOptical=once(once(optical,opticalSignature,opticalSignature.replace(') ->', ', slot: u32) ->')),queryBlock,`  if (slot >= 13u) {
    directStageRecords[directSkyRecord].skyError = 1u; return -1.0;
  }
  let bit = 1u << slot;
  if ((directStageRecords[directSkyRecord].skyExpected & bit) == 0u) {
    directStageRecords[directSkyRecord].skyError = 1u; return -1.0;
  }
  let query = directStageRecords[directSkyRecord].skyQueries[slot];
  if (query.state != 2u) {
    directStageRecords[directSkyRecord].skyError = 1u; return -1.0;
  }
  directStageRecords[directSkyRecord].skyQueries[slot].state = 3u;
  directSkyConsumed |= bit;
  let blocked = query.root;`);
    resolve=once(resolve,optical,cachedOptical);
    const resolveMain=guard+load+`  if (directStageRecords[recordIndex].skyActive == 0u) { return; }
  if (directStageRecords[recordIndex].skyPhase != 1u || directStageRecords[recordIndex].skyViewReady != 2u
      || directStageRecords[recordIndex].skyError != 0u) {
    directStageRecords[recordIndex].skyError = 1u;
    directStageRecords[recordIndex].color = vec3f(0.0); return;
  }
  directSkyRecord = recordIndex;
  directSkyConsumed = 0u;
  let color = getPrimarySkyColorFromProMiss(rd);
  if (directSkyConsumed != directStageRecords[recordIndex].skyExpected) { directStageRecords[recordIndex].skyError = 1u; }
  directStageRecords[recordIndex].color = select(color, vec3f(0.0), directStageRecords[recordIndex].skyError != 0u);
  directStageRecords[recordIndex].skyPhase = 2u;
}`;
    const files={};
    const stage=(file,main,extra='')=>{files[file]=selector.selectStageModuleSource(once(rewritten['direct-prepare.wgsl'],originalMain,main)+extra,'directMain');};
    stage('direct-prepare.wgsl',init);
    stage('direct-sky-view-body.wgsl',body);
    stage('direct-sky-sun-prepare.wgsl',sunPrepare,helpers);
    stage('direct-sky-sun-body.wgsl',body);
    files['direct-sky-resolve.wgsl']=selector.selectStageModuleSource(once(resolve,originalMain,resolveMain)
      +'\nvar<private> directSkyRecord:u32;\nvar<private> directSkyConsumed:u32;\n','directMain');
    for(const file of ['direct-lighting.wgsl','direct-solar-visibility.wgsl','direct-solar-lighting.wgsl','direct-compose.wgsl'])files[file]=rewritten[file];
    const catalog=getStageCatalog();
    if(Object.keys(files).join()!==catalog.map(s=>s.file).join())throw Error('Sky query catalog mismatch');
    const queryLayout={size:32,stride:32,alignment:16,members:[
      {name:'origin',type:'vec3f',offset:0},{name:'root',type:'f32',offset:12},
      {name:'position',type:'vec3f',offset:16},{name:'state',type:'u32',offset:28}]};
    const pixelLayout={size:464,stride:464,alignment:16,members:[
      {name:'color',type:'vec3f',offset:0},{name:'solarVisibility',type:'f32',offset:12},
      {name:'skyViewRoot',type:'f32',offset:16},{name:'skyViewReady',type:'u32',offset:20},
      {name:'skyPhase',type:'u32',offset:24},{name:'skyActive',type:'u32',offset:28},
      {name:'skyError',type:'u32',offset:32},{name:'skyExpected',type:'u32',offset:36},
      {name:'skyQueries',type:'array<DirectSkyQuery,13>',offset:48}]};
    return {...graph,files,manifest:{...graph.manifest,bytesPerPixel:464,
      skyQueries:{version:1,slots:13,queryStride:32,queriesOffset:48,phaseOffset:24,errorOffset:32},
      layouts:{...graph.manifest.layouts,DirectSkyQuery:queryLayout,DirectCompactPixel:pixelLayout},
      stages:Object.keys(files),stageCatalog:catalog,executionStageIds:catalog.map(s=>s.id),
      stageOrder:catalog.map(s=>s.id.slice(6).replace(/^./,c=>c.toLowerCase())),
      memoryExamples:graph.manifest.memoryExamples.map(({width,height})=>({width,height,bytes:width*height*464,MiB:width*height*464/1048576})),
      execution:'Tile-major initialization, biased small-body view root, exact camera/scatter Sun roots, sky resolve, canonical local/solar/compose.'}};
  }
  window.EngineDirectSkyQueryBuilder={getStageCatalog,createSkyQueryDirectTransport};
})();
