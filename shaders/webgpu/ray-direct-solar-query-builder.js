(function () {
  const names = ['direct-prepare', 'direct-lighting', 'direct-solar-visibility',
    'direct-solar-air-prepare', 'direct-solar-air-body', 'direct-solar-lighting', 'direct-compose'];
  function getStageCatalog() {
    return names.map(name => ({ id: name.replace(/-([a-z])/g, (_, c) => c.toUpperCase()),
      file: name + '.wgsl', readonly: name === 'direct-compose', workgroupsZ: 1 }));
  }
  function once(source, before, after) {
    if (!before || source.split(before).length !== 2) throw Error('Solar air query policy changed');
    return source.replace(before, after);
  }
  function createSolarQueryDirectTransport(graph) {
    const selector = window.EngineWgslModuleSelector, range = selector?.functionRange;
    if (!range || graph?.manifest?.recordType !== 'DirectCompactPixel'
      || graph.manifest.bytesPerPixel !== 16 || graph.manifest.primaryWater !== false
      || graph.manifest.apertureSampleABI || graph.manifest.tileABI?.bytes !== 16)
      throw Error('Solar air queries require ordinary dry compact Direct');
    const source = graph.files['direct-solar-lighting.wgsl'];
    const fn = name => range(source, name).text;
    const compact = text => text.replace(/\s+/g, '');
    if (compact(fn('cloudOpticalDepth')) !== 'fncloudOpticalDepth(pos:vec3f,dir:vec3f,maxDist:f32)->f32{return0.0;}')
      throw Error('Solar air query cloud transport is not supported');
    const optical = fn('opticalDepthToSun');
    const query = `  let up = normalize(pos - uBodyCenter());
  let blocked = intersectGravityBody(pos + up * SURFACE_RAY_BIAS, sunDir);`;
    once(optical, query, '');
    const solar = fn('shadeSolarInternal');
    once(solar, '  let pos = ro + rd * hit.t;', '');
    once(solar, 'sunColor = sunAtmosphereColor(pos);', '');
    const atmosphereColor = fn('sunAtmosphereColor');
    once(atmosphereColor, '  let sunDir = normalize(u.sunDirIntensity.xyz);', '');
    once(atmosphereColor, '  let od = opticalDepthToSun(pos, sunDir, atmosphereRadius, scaleHeight);', '');
    const begin = '  let sunDir = normalize(u.sunDirIntensity.xyz);';
    const end = '        var sunColor = vec3f(1.0);';
    once(solar, begin, begin); once(solar, end, end);
    const header = `fn shadeSolarInternal(ro: vec3f, rd: vec3f, hit: Hit, allowMainShadows: f32, allowPlayerShadows: f32, prior: vec3f, visibility: f32) -> vec3f {
  if (hit.emission > 0.001) { return prior; }
  let pos = ro + rd * hit.t;
  var outCol = prior;
`;
    if (compact(solar.slice(0, solar.indexOf(begin))) !== compact(header))
      throw Error('Solar air receiver policy changed');
    const prefix = solar.slice(solar.indexOf(begin), solar.indexOf(end));
    if (!prefix.includes('sunShadow = visibility;') || prefix.includes('directionalShadow('))
      throw Error('Resolved solar visibility required');
    // Keep all original nested gates, including the cloud-multiplied visibility.
    const expected = `  let sunDir = normalize(u.sunDirIntensity.xyz);
  if (u.atmosphereParams.x > 0.5 && u.sunDirIntensity.w > 0.001) {
    let sunDiff = softSunDiffuse(dot(hit.normal, sunDir));
    if (sunDiff > 0.0001) {
      var sunShadow = 1.0;
      if (allowMainShadows > 0.5) {
        sunShadow = visibility;
      }
      if (u.atmosphereParams.z > 0.5 && hit.isGravityBody > 0.5 && hit.t > 500.0) {
        let cloudShadowView = smoothstep(5000.0, 50000.0, uCameraHeight());
        let cloudShadow = exp(-cloudOpticalDepth(pos + hit.normal * 8.0, sunDir, -1.0) * 0.00008);
        sunShadow = sunShadow * mix(1.0, cloudShadow, cloudShadowView);
      }
      // A fully occluded solar term contributes nothing; retain the night tail below.
      if (sunShadow != 0.0) {
`;
    if (compact(prefix) !== compact(expected)) throw Error('Solar air demand gates changed');
    once(solar, '  if (hit.emission > 0.001) { return prior; }', '');
    const struct = source.match(/struct DirectCompactPixel\s*\{[^}]*\}/)?.[0];
    if (!struct || compact(struct) !== 'structDirectCompactPixel{color:vec3f,solarVisibility:f32,}')
      throw Error('Solar air compact record changed');
    const declaration = `struct DirectCompactPixel {
  color: vec3f, solarVisibility: f32,
  solarOrigin: vec3f, solarState: u32,
  solarRoot: f32,
}`;
    const rewritten = Object.fromEntries(Object.entries(graph.files).map(([file, code]) =>
      [file, once(code, struct, declaration)]));
    rewritten['direct-prepare.wgsl'] = once(rewritten['direct-prepare.wgsl'],
      'DirectCompactPixel(color, 1.0)', 'DirectCompactPixel(color, 1.0, vec3f(0.0), 0u, 0.0)');
    const main = range(rewritten['direct-solar-lighting.wgsl'], 'directMain').text;
    const guard = main.slice(0, main.indexOf('  let baseUv ='));
    if (!guard.includes('arrayLength(&directStageRecords)')) throw Error('Solar air capacity guard missing');
    const load = `  let baseUv = proScreenUv(pixel, dims);
  let hit = loadPrimaryHit(pixel);
  let camPos = uCamPos();
  let rd = proCameraRay(baseUv, vec2f(0.0), 0.0);
`;
    const producer = `fn directPrepareSolarAir(ro:vec3f, rd:vec3f, hit:Hit, visibility:f32, index:u32) {
  if (hit.emission > 0.001) { return; }
  let pos = ro + rd * hit.t;
  let allowMainShadows = 1.0;
${prefix}        if (u.atmosphereParams.z > 0.5) {
          let up = normalize(pos - uBodyCenter());
          directStageRecords[index].solarOrigin = pos + up * SURFACE_RAY_BIAS;
          directStageRecords[index].solarState = 2u;
        }
      }
    }
  }
}`;
    const prepareMain = guard + `  directStageRecords[recordIndex].solarOrigin = vec3f(0.0);
  directStageRecords[recordIndex].solarRoot = 0.0;
  directStageRecords[recordIndex].solarState = 1u;
` + load + `  if (hit.t < 0.0 || hit.isRing > 0.5) { return; }
  directPrepareSolarAir(camPos, rd, hit, directStageRecords[recordIndex].solarVisibility, recordIndex);
}`;
    const bodyMain = guard + `  if (directStageRecords[recordIndex].solarState != 2u) { return; }
  let direction = normalize(u.sunDirIntensity.xyz);
  let root = intersectGravityBody(directStageRecords[recordIndex].solarOrigin, direction);
  directStageRecords[recordIndex].solarRoot = root;
  directStageRecords[recordIndex].solarState = select(5u, 3u, abs(root) <= 3.402823e38);
}`;
    const resolvedOptical = once(optical, query, `  if (directStageRecords[directSolarRecord].solarState != 3u) {
    directStageRecords[directSolarRecord].solarState = 5u; return -1.0;
  }
  let blocked = directStageRecords[directSolarRecord].solarRoot;
  directStageRecords[directSolarRecord].solarState = 4u;
  directSolarConsumed = 1u;`);
    let resolved = once(rewritten['direct-solar-lighting.wgsl'], optical, resolvedOptical);
    const resolveMain = once(once(main,
      '  if (hit.t < 0.0 || hit.isRing > 0.5) { return; }',
      `  let state = directStageRecords[recordIndex].solarState;
  if (state != 1u && state != 3u) {
    directStageRecords[recordIndex].solarState = 5u;
    directStageRecords[recordIndex].color = vec3f(0.0); return;
  }
  if (hit.t < 0.0 || hit.isRing > 0.5) { return; }
  directSolarRecord = recordIndex;
  directSolarConsumed = 0u;`), '\n}', `
  if (directSolarConsumed != select(0u, 1u, state == 3u)) {
    directStageRecords[recordIndex].solarState = 5u;
    directStageRecords[recordIndex].color = vec3f(0.0);
  }
}`);
    resolved = once(resolved, main, resolveMain)
      + '\nvar<private> directSolarRecord:u32;\nvar<private> directSolarConsumed:u32;\n';
    const files = {};
    for (const name of names) {
      const file = name + '.wgsl';
      if (name === 'direct-solar-air-prepare')
        files[file] = selector.selectStageModuleSource(once(rewritten['direct-solar-lighting.wgsl'], main, prepareMain) + '\n' + producer, 'directMain');
      else if (name === 'direct-solar-air-body')
        files[file] = selector.selectStageModuleSource(once(rewritten['direct-solar-lighting.wgsl'], main, bodyMain), 'directMain');
      else if (name === 'direct-solar-lighting') files[file] = selector.selectStageModuleSource(resolved, 'directMain');
      else files[file] = rewritten[file];
    }
    const pixelLayout = { size:48, stride:48, alignment:16, members:[
      { name:'color', type:'vec3f', offset:0 }, { name:'solarVisibility', type:'f32', offset:12 },
      { name:'solarOrigin', type:'vec3f', offset:16 }, { name:'solarState', type:'u32', offset:28 },
      { name:'solarRoot', type:'f32', offset:32 },
    ] };
    return { ...graph, files, manifest: { ...graph.manifest, bytesPerPixel:48,
      solarAirQueries:{version:1,originOffset:16,stateOffset:28,rootOffset:32},
      layouts:{...graph.manifest.layouts,DirectCompactPixel:pixelLayout},
      stages:Object.keys(files),stageCatalog:getStageCatalog(),
      stageOrder:getStageCatalog().map(stage=>stage.id.slice(6).replace(/^./,c=>c.toLowerCase())),
      memoryExamples:graph.manifest.memoryExamples.map(({width,height})=>({width,height,
        bytes:width*height*48,MiB:width*height*48/1048576})),
      execution:'Tile-major original prepare/local/solar visibility; solar-air demand -> canonical body query -> original solar color -> compose. Incomplete queries reject color.',
    } };
  }
  window.EngineDirectSolarQueryBuilder = {createSolarQueryDirectTransport,getStageCatalog};
})();
