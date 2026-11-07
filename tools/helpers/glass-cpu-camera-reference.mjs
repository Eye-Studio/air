const names = ['glass-prepare.wgsl', 'glass-expand.wgsl', 'glass-lighting.wgsl',
  'glass-solar-lighting.wgsl', 'glass-compose.wgsl'];
const lanes = [1, 1, 3, 3, 1];
const once = (source, from, to) => {
  if (source.split(from).length !== 2) throw Error('Glass CPU camera source anchor drift');
  return source.replace(from, to);
};

/** Independent supplied-ray reference. Rays are F32 origin/direction pairs in
 * full shared-target pixel order (dims.x stride), not a lens reconstruction.
 * Host owns matching primary/frame/geometry and normalized finite CPU rays. */
export function createGlassCpuCameraReference({ h, graph, params } = {}) {
  if (params?.primaryWater !== false || params?.primarySkyDeferred !== false || params.glassSkyStage === true)
    throw Error('Expected dry non-deferred five-stage Glass parameters');
  const canonical = h.manifest.buildGlassTransportWGSL(h.ray, params), m = graph?.manifest;
  if (!m || m.recordType !== 'GlassCompactPixel' || m.bytesPerPixel !== 1104 || m.entryPoint !== 'glassMain'
      || m.tileABI?.group !== 2 || m.tileABI.binding !== 1 || m.tileABI.bytes !== 16
      || JSON.stringify(Object.keys(graph.files ?? {})) !== JSON.stringify(names)
      || JSON.stringify(m) !== JSON.stringify(canonical.manifest)
      || names.some(name => graph.files[name] !== canonical.files[name]))
    throw Error('Expected exact finalized canonical dry 1104B Glass graph');
  const range = h.window.EngineGlassTransportBuilder.functionRange, selector = h.window.EngineWgslModuleSelector;
  const legs = new Set(['integrateAtmosphereSegment', 'sunVisibilityFromCamera', 'sunVisibilityFromScene',
    'getSkyColorInternal', 'getPrimarySkyColorFromProMiss']);
  const tubeLegs = new Set(['glassStagePrepare', 'glassTransmissionPrepare', 'glassSpecularGlint', 'composeGlassColor']);
  const anchors = new Set(['uCamPos', 'proCameraRay', 'intersectGravityBodyShellRange', 'heightAboveGravityBody',
    'orbitalLocalPoint', 'globalReliefRadialAltitude', 'globalReliefDirection', 'glassMain']);
  const files = {};
  for (const [index, name] of names.entries()) {
    let source = graph.files[name];
    if (/qaGlass|@group\s*\(\s*3\s*\)/.test(source)) throw Error('Glass CPU reference namespace/group collision');
    const reachable = selector.selectStageModuleSource(source, 'glassMain');
    for (const match of selector.maskStageComments(reachable).matchAll(/\bfn\s+(\w+)\s*\(/g)) {
      const fn = range(source, match[1]).text;
      if (!fn.includes('uCamPos()')) continue;
      if (tubeLegs.has(match[1])) {
        const predicate = 'insideOrbitalTube(uCamPos() - uBodyCenter())';
        if (fn.split(predicate).length !== 2 || fn.replace(predicate, '').includes('uCamPos()'))
          throw Error(`Unaudited Glass tube camera policy: ${match[1]}`);
        source = once(source, fn, once(fn, predicate, 'insideOrbitalTube(qaGlassOrigin - uBodyCenter())'));
      } else if (match[1] === 'labSurfaceDifferentials') {
        if (fn !== range(h.ray.createRayBoxMaterialsWGSL(), match[1]).text)
          throw Error('Canonical material differential drift');
        source = once(source, fn, once(fn, 'let cameraRay = pos - uCamPos();', 'let cameraRay = pos - qaGlassOrigin;'));
      } else if (match[1] === 'intersectGlobalReliefDistance') {
        const anchor = 'normalize(uCamPos() - uBodyCenter()) * (R + uCameraHeight()) + ro - uCamPos()';
        if (fn.split(anchor).length !== 2 || fn.replace(anchor, '').includes('uCamPos()'))
          throw Error('Unaudited relief origin reconstruction');
      } else if (legs.has(match[1])) source = once(source, fn, fn.replaceAll('uCamPos()', 'qaGlassOrigin'));
      else if (!anchors.has(match[1])) throw Error(`Unaudited camera-origin consumer: ${match[1]}`);
    }
    const entry = range(source, 'glassMain').text;
    const bounds = '  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }';
    let updated = once(entry, bounds, bounds + `
  if (gid.z >= ${lanes[index]}u) { return; }
  let qaGlassIndex = u32(pixel.y) * dims.x + u32(pixel.x);
  if (qaGlassIndex >= arrayLength(&qaGlassRays)) { return; }
  qaGlassOrigin = qaGlassRays[qaGlassIndex].origin.xyz;
`);
    if (updated.includes('let camPos = uCamPos();')) updated = once(updated,
      'let camPos = uCamPos();', 'let camPos = qaGlassOrigin;');
    if (updated.includes('proCameraRay(baseUv, vec2f(0.0), 0.0)')) updated = once(updated,
      'proCameraRay(baseUv, vec2f(0.0), 0.0)', 'qaGlassRays[qaGlassIndex].direction.xyz');
    const declarations = `struct QaGlassRay { origin: vec4f, direction: vec4f }
@group(3) @binding(0) var<storage, read> qaGlassRays: array<QaGlassRay>;
var<private> qaGlassOrigin: vec3f;
`;
    files[name] = selector.selectStageModuleSource(declarations + source.replace(entry, updated), 'glassMain');
  }
  return { ...structuredClone(graph), files, manifest: { ...structuredClone(m),
    cpuCameraReference: { group: 3, binding: 0, rayStride: 32, pixelStride: 'shared-target-width',
      suppliedRays: true, nominalPrecisionAnchors: true },
    qualityAccepted: false, performanceAccepted: false, ordinaryAccepted: false } };
}
