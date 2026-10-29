/** Bounded clear-air sky queries in the shared tiled Direct record. Hosts own dispatch. */
(function () {
  const STAGES = Object.freeze([
    ['directSkySetup', 'direct-sky-setup.wgsl', false, 1, 'Direct sky setup'],
    ['directSkySamples', 'direct-sky-samples.wgsl', false, 12, 'Direct sky solar samples'],
    ['directSkyCompose', 'direct-sky-compose.wgsl', false, 1, 'Direct sky compose'],
    ['directPrepare', 'direct-prepare.wgsl', false, 1, 'Direct prepare'],
    ['directLighting', 'direct-lighting.wgsl', false, 1, 'Direct local lighting'],
    ['directSolarVisibility', 'direct-solar-visibility.wgsl', false, 1, 'Direct solar visibility'],
    ['directSolarLighting', 'direct-solar-lighting.wgsl', false, 1, 'Direct solar lighting'],
    ['directCompose', 'direct-compose.wgsl', true, 1, 'Direct compose'],
  ].map(([id, file, readonly, workgroupsZ, label]) => Object.freeze({ id, file, readonly, workgroupsZ, label })));

  function split(source, marker) {
    const index = source.indexOf(marker);
    if (index < 0 || source.indexOf(marker, index + marker.length) >= 0) {
      throw Error('Direct sky wavefront policy changed: ' + marker);
    }
    return [source.slice(0, index), source.slice(index + marker.length)];
  }
  function replace(source, marker, value) {
    const [before, after] = split(source, marker);
    return before + value + after;
  }

  function extend(graph, ray, { cloudTransport = false } = {}) {
    if (typeof cloudTransport !== 'boolean') throw TypeError('cloudTransport must be boolean');
    const builder = window.EngineDirectTransportBuilder;
    const names = STAGES.slice(3).map(stage => stage.file);
    const manifest = graph?.manifest;
    if (!graph?.files || Object.keys(graph.files).join() !== names.join()
      || manifest?.recordType !== 'DirectCompactPixel' || manifest.bytesPerPixel !== 16
      || manifest.primaryWater !== false || manifest.primarySkyDeferred !== false
      || manifest.entryPoint !== 'directMain' || !manifest.tileABI) {
      throw Error('Expected unpruned dry compact Direct graph with canonical sky');
    }
    const fn = (source, name) => builder.functionRange(source, name).text;
    const oldFields = [{ name: 'color', type: 'vec3f' }, { name: 'solarVisibility', type: 'f32' }];
    const fields = [...oldFields,
      { name: 'skyDirection', type: 'vec3f' }, { name: 'skyBodyDistance', type: 'f32' },
      { name: 'skyPath', type: 'vec2f' }, { name: 'skySolarDepth', type: 'array<f32, 12>' },
      { name: 'skyVisibility', type: 'vec4f' }, { name: 'skySolarTransmittance', type: 'vec4f' }];
    const record = builder.declaration('DirectCompactPixel', fields);
    const oldRecord = builder.declaration('DirectCompactPixel', oldFields);
    const recordLayout = builder.layout(fields, {
      vec3f: { size: 12, alignment: 16 }, f32: { size: 4, alignment: 4 },
      vec2f: { size: 8, alignment: 8 }, 'array<f32, 12>': { size: 48, alignment: 4 },
      vec4f: { size: 16, alignment: 16 },
    });
    const prepareSource = graph.files[names[0]];
    const prepare = fn(prepareSource, 'directMain');
    const prepareBody = `  var color = vec3f(0.0);
  if (hit.t < 0.0) { color = getPrimarySkyColor(rd); }
  else if (hit.isRing > 0.5) { color = hit.color; }
  directStageRecords[recordIndex] = DirectCompactPixel(color, 1.0);`;
    const [prefix, tail] = split(prepare, prepareBody);
    if (tail !== '\n}') throw Error('Direct sky wavefront prepare tail changed');
    split(prefix, '  if (recordIndex >= arrayLength(&directStageRecords)) { return; }');
    split(prefix, '  let hit = loadPrimaryHit(pixel);');
    split(prefix, '  let rd = proCameraRay(baseUv, vec2f(0.0), 0.0);');
    const sky = fn(prepareSource, 'getSkyColorInternal');
    if (sky !== fn(ray.createRaySkyWGSL(), 'getSkyColorInternal')) throw Error('Direct sky wavefront noncanonical sky policy');
    const widened = {};
    for (const [i, name] of names.entries()) {
      const source = graph.files[name];
      if (/SkyFrame|skyFrameData|skyViewLut|atmosphereCooperative|directSkyWavefront|AtmosphereQuadrature|AtmosphereSampleOptics/.test(source)) {
        throw Error('Direct sky wavefront incompatible source or name collision');
      }
      split(source, `@group(2) @binding(0) var<storage, ${i === 4 ? 'read' : 'read_write'}> directStageRecords: array<DirectCompactPixel>;`);
      split(source, '@compute @workgroup_size(8, 8)\nfn directMain(');
      if (fn(source, 'getSkyColorInternal') !== sky) throw Error('Direct sky wavefront inconsistent sky policy');
      widened[name] = replace(source, oldRecord, record);
    }
    // Do not load the enlarged record (including inactive sample fields) by value.
    const prior = `  let prior = directStageRecords[recordIndex];
  directStageRecords[recordIndex].color = shadeSolarInternal(camPos, rd, hit, 1.0, 1.0, prior.color, prior.solarVisibility);`;
    widened[names[3]] = replace(widened[names[3]], prior,
      `  let priorColor = directStageRecords[recordIndex].color;
  let priorVisibility = directStageRecords[recordIndex].solarVisibility;
  directStageRecords[recordIndex].color = shadeSolarInternal(camPos, rd, hit, 1.0, 1.0, priorColor, priorVisibility);`);
    const ownedPrepare = cloudTransport ? replace(prepareBody,
      '  directStageRecords[recordIndex] = DirectCompactPixel(color, 1.0);',
      '  directStageRecords[recordIndex].color = color;\n  directStageRecords[recordIndex].solarVisibility = 1.0;')
      : `  directStageRecords[recordIndex].solarVisibility = 1.0;
  if (!(hit.t < 0.0)) {
    var color = vec3f(0.0);
    if (hit.isRing > 0.5) { color = hit.color; }
    directStageRecords[recordIndex].color = color;
  }`;
    widened[names[0]] = replace(widened[names[0]], prepareBody, ownedPrepare);

    let helpers = '', bodies = ['', '', ''];
    if (!cloudTransport) {
      if (typeof ray?.createAtmosphereQuadratureWGSL !== 'function') throw Error('Canonical atmosphere quadrature required');
      const canonical = ray.createRayAtmosphereWGSL();
      for (const name of ['integrateAtmosphereSegment', 'atmosphereDensity', 'opticalDepthToSun']) {
        if (fn(prepareSource, name) !== fn(canonical, name)) throw Error('Direct sky wavefront noncanonical atmosphere: ' + name);
      }
      let quadrature = ray.createAtmosphereQuadratureWGSL();
      // Keep the existing density/optical-depth implementations, with no duplicate declarations.
      for (const name of ['atmosphereDensity', 'atmosphereUnoccludedSunDepth']) {
        quadrature = replace(quadrature, fn(quadrature, name), '');
      }
      const integration = fn(canonical, 'integrateAtmosphereSegment');
      const loopStart = '  for (var i = 0; i < 12; i = i + 1) {';
      const [, loopTail] = split(integration, loopStart);
      const [loop, alphaTail] = split(loopTail, '  let alpha =');
      const [alpha] = split(alphaTail, '\n  return vec4f(scatter, alpha);');
      const [samplePrefix] = split(loop, '    let segmentTransmittance =');
      let reduction = replace(samplePrefix, 'pathStart + path * fi', 'path.x + path.y * fi');
      reduction += `    let optics = atmosphereSampleOptics(density, stepLen,
      directStageRecords[recordIndex].skySolarDepth[u32(i)], parameters);
    if (optics.illuminated != 0u) {
`;
      const [, scatterTail] = split(loop, '      scatter =');
      const [scatterExpression] = split(scatterTail, '\n    }');
      reduction += '      scatter =' + scatterExpression
        .replaceAll('transSun', 'optics.sunTransmittance').replaceAll('segmentScatter', 'optics.segmentScatter')
        .replaceAll('solarIrradiance(u.sunDirIntensity.w)', 'parameters.irradiance') + '\n    }\n';
      const [, transTail] = split(loop, '    transView =');
      reduction += '    transView =' + transTail.replaceAll('segmentTransmittance', 'optics.transmittance');
      let resolved = replace(sky, 'fn getSkyColorInternal(rd: vec3f, allowClouds: f32) -> vec3f {',
        'fn directSkyWavefrontColor(rd: vec3f, bodyDistance: f32, atmosphere: vec4f) -> vec3f {');
      const calculationStart = '  let atmosphereThicknessForGlow =';
      const transmissionStart = '  var sunViewTransmittance = vec3f(1.0);';
      const calculationEnd = '  let sunViewLuma =';
      for (const marker of [calculationStart, transmissionStart, calculationEnd]) split(sky, marker);
      const a = sky.indexOf(calculationStart), b = sky.indexOf(transmissionStart), c = sky.indexOf(calculationEnd);
      if (!(a < b && b < c)) throw Error('Direct sky wavefront camera transmission ordering changed');
      const cameraCalculation = sky.slice(a, c);
      resolved = replace(resolved, sky.slice(b, c),
        '  let sunViewTransmittance = directStageRecords[0].skySolarTransmittance.xyz;\n');
      resolved = replace(resolved, 'sunVisibilityFromCamera(sunDir) * sunVisibilityFromScene(sunDir)',
        'directStageRecords[0].skyVisibility.x * directStageRecords[0].skyVisibility.y');
      resolved = replace(resolved, '  let bodyBlockRay = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);',
        '  let bodyBlockRay = bodyDistance;');
      resolved = replace(resolved, '  // Reuse the identical body query above; positive roots clip the same segment.\n  let atmosphere = integrateAtmosphereSegment(rd, bodyBlockRay, false);\n', '');
      resolved = replace(resolved, `  if (allowClouds > 0.5) {
    let clouds = integrateClouds(rd, -1.0);
    sky = sky * (1.0 - clouds.a) + clouds.rgb;
  }`, '');
      helpers = quadrature + `
fn directSkyWavefrontIntegral(recordIndex: u32, rd: vec3f) -> vec4f {
  let path = directStageRecords[recordIndex].skyPath;
  if (!(path.y > 0.0)) { return vec4f(0.0); }
  let scaleHeight = BODY_ATMOSPHERE_SCALE_HEIGHT;
  let parameters = atmosphereQuadratureParameters(rd);
  let stepLen = path.y / 12.0;
  var transView = vec3f(1.0);
  var scatter = vec3f(0.0);
${loopStart}${reduction}  let alpha =${alpha}
  return vec4f(scatter, alpha);
}
` + resolved;
      bodies = [
        `  // Record zero owns tile-wide metadata, even when the first pixel is not a miss.
  if (gid.x == 0u && gid.y == 0u && gid.z == 0u) {
    let sunDir = normalize(u.sunDirIntensity.xyz);
    let localUp = normalize(uCamPos() - uBodyCenter());
    let cameraVisibility = sunVisibilityFromCamera(sunDir);
    let sceneVisibility = sunVisibilityFromScene(sunDir);
${cameraCalculation}
    directStageRecords[0].skyVisibility = vec4f(cameraVisibility, sceneVisibility, 0.0, 0.0);
    directStageRecords[0].skySolarTransmittance = vec4f(sunViewTransmittance, 0.0);
  }
  if (!(hit.t < 0.0)) { return; }
  let localUp = normalize(uCamPos() - uBodyCenter());
  let bodyHit = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);
  directStageRecords[recordIndex].skyDirection = rd;
  directStageRecords[recordIndex].skyBodyDistance = bodyHit;
  directStageRecords[recordIndex].skyPath = atmosphereQuadratureRange(rd, -1.0, bodyHit);`,
        `  if (!(hit.t < 0.0) || gid.z >= 12u) { return; }
  let path = directStageRecords[recordIndex].skyPath;
  if (!(path.y > 0.0)) { return; }
  let direction = directStageRecords[recordIndex].skyDirection;
  let fi = (f32(gid.z) + 0.5) / 12.0;
  let pos = uCamPos() + direction * (path.x + path.y * fi);
  let thickness = max(BODY_ATMOSPHERE_THICKNESS * u.atmosphereColor.x, 0.1);
  directStageRecords[recordIndex].skySolarDepth[gid.z] = opticalDepthToSun(pos,
    normalize(u.sunDirIntensity.xyz), uGravityBodyRadius() + thickness, BODY_ATMOSPHERE_SCALE_HEIGHT);`,
        `  if (!(hit.t < 0.0)) { return; }
  let direction = directStageRecords[recordIndex].skyDirection;
  let atmosphere = directSkyWavefrontIntegral(recordIndex, direction);
  directStageRecords[recordIndex].color = directSkyWavefrontColor(direction,
    directStageRecords[recordIndex].skyBodyDistance, atmosphere);`,
      ];
    }
    const files = {};
    for (let i = 0; i < 3; i++) {
      files[STAGES[i].file] = replace(replace(widened[names[0]], fn(widened[names[0]], 'directMain'),
        prefix + bodies[i] + '\n}'), '@compute @workgroup_size(8, 8)\n', helpers + '\n@compute @workgroup_size(8, 8)\n');
    }
    Object.assign(files, widened);
    const stageOrder = STAGES.map(stage => stage.id.slice('direct'.length).replace(/^./, c => c.toLowerCase()));
    return { ...graph, files, manifest: { ...manifest,
      bytesPerPixel: recordLayout.stride, layouts: { ...manifest.layouts, DirectCompactPixel: recordLayout },
      binding: { ...manifest.binding, skySetup: 'read_write', skySamples: 'read_write', skyCompose: 'read_write' },
      stages: STAGES.map(stage => stage.file), stageOrder,
      dispatchWorkgroupsZ: Object.fromEntries(stageOrder.map((phase, i) => [phase, STAGES[i].workgroupsZ])),
      memoryExamples: manifest.memoryExamples.map(({ width, height }) => ({ width, height,
        bytes: width * height * recordLayout.stride, MiB: width * height * recordLayout.stride / 1048576 })),
      execution: 'For each bounded tile: ' + stageOrder.join(' -> ') + '; identical Gbuffer and uniform snapshot. Record zero owns tile-wide camera metadata. Sky sample Z=12. Cloud banks retain original prepare sky evaluation.',
    } };
  }
  window.EngineDirectSkyWavefront = Object.freeze({ extend, STAGES });
})();
