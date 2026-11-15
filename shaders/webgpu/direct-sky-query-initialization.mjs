// OFF source-only candidate. No composer or host imports this module.
export const skyQueryClear = '  for (var i = 0u; i < 13u; i++) { directStageRecords[recordIndex].skyQueries[i] = DirectSkyQuery(); }';
export const skyBodyPhaseOne = `  } else if (phase == 1u) {
    if (lane >= 13u || directStageRecords[recordIndex].skyQueries[lane].state != 1u) { return; }
    origin = directStageRecords[recordIndex].skyQueries[lane].origin;
    direction = normalize(u.sunDirIntensity.xyz);
  } else { return; }`;

export const maskedSkyBodyPhaseOne = skyBodyPhaseOne.replace(
  '    if (lane >= 13u ||',
  `    if (lane >= 13u) { return; }
    if ((directStageRecords[recordIndex].skyExpected & (1u << lane)) == 0u) { return; }
    if (`);
export const guardedSkyBodyPhaseOne = maskedSkyBodyPhaseOne;

export const skySolarStore = `fn directSkyStoreSolar(index:u32, lane:u32, pos:vec3f) {
  let up = normalize(pos - uBodyCenter());
  directStageRecords[index].skyQueries[lane] = DirectSkyQuery(
    pos + up * SURFACE_RAY_BIAS, 0.0, pos, 1u);
}`;
const scatterTail = `  for (var i = 0; i < 12; i = i + 1) {
    let fi = (f32(i) + 0.5) / 12.0;
    let samplePos = uCamPos() + rd * (pathStart + path * fi);
    directSkyStoreSolar(index, u32(i) + 1u, samplePos);
  }
  directStageRecords[index].skyExpected |= 8190u;
}`;
const scatterPrefix = `fn directSkyPrepareScatter(index:u32, rd:vec3f, maxDist:f32) {

  if (u.atmosphereParams.z < 0.5) {
    return;
  }
  let sunDir = normalize(u.sunDirIntensity.xyz);
  let localUp = normalize(uCamPos() - uBodyCenter());
  let atmosphereThickness = max(BODY_ATMOSPHERE_THICKNESS * u.atmosphereColor.x, 0.1);
  let atmosphereRadius = uGravityBodyRadius() + atmosphereThickness;
  let scaleHeight = BODY_ATMOSPHERE_SCALE_HEIGHT;
  let range = intersectGravityBodyShellRange(uCamPos(), rd, atmosphereRadius);
  let pathStart = max(range.x, 0.0);
  var pathEnd = range.y;
  if (maxDist > 0.0) {
    pathEnd = min(pathEnd, maxDist);
  }
  if (pathEnd <= pathStart) { return; }

  let path = max(pathEnd - pathStart, 0.0);
  if (path <= 0.0001) {
    return;
  }


`;
const preparationPrefix = `fn directMain(@builtin(global_invocation_id) gid: vec3u) {
  let pixel = glassTilePixel(gid);
  let dims = textureDimensions(gbufHit0);
  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }
  let recordIndex = glassTileRecordIndex(gid);
  if (recordIndex >= arrayLength(&directStageRecords)) { return; }
  let baseUv = proScreenUv(pixel, dims);
  let hit = loadPrimaryHit(pixel);
  let camPos = uCamPos();
  let rd = proCameraRay(baseUv, vec2f(0.0), 0.0);
  if (directStageRecords[recordIndex].skyActive == 0u) { return; }
  if (directStageRecords[recordIndex].skyPhase != 0u || directStageRecords[recordIndex].skyViewReady != 2u) {
    directStageRecords[recordIndex].skyError = 1u; return;
  }
`;
const preparationTail = `  directStageRecords[recordIndex].skyPhase = 1u;
  directStageRecords[recordIndex].skyExpected = 0u;
${skyQueryClear}
  if (u.atmosphereParams.z > 0.5) {
    let localUp = normalize(uCamPos() - uBodyCenter());
    directSkyStoreSolar(recordIndex, 0u, uCamPos() + localUp * SURFACE_RAY_BIAS);
    directStageRecords[recordIndex].skyExpected = 1u;
  }
  directSkyPrepareScatter(recordIndex, rd, directStageRecords[recordIndex].skyViewRoot);
}`;

/** Requires the existing selector and an exact canonical graph rebuilt by the
 * caller from the same immutable base. Exact byte equality rejects drift in ALL
 * producers/consumers, including resolver and shared body aliases. The caller
 * must not provide an independently mutated graph as its canonical reference.
 */
export function optimizeDirectSkyQueryInitialization(graph, {canonicalGraph, functionRange} = {}) {
  auditDirectSkyQueryInitialization(graph);
  if (!canonicalGraph || typeof functionRange !== 'function'
      || graph.manifest.skyQueryInitialization
      || JSON.stringify(graph.manifest) !== JSON.stringify(canonicalGraph.manifest)
      || Object.keys(graph.files).join() !== Object.keys(canonicalGraph.files).join()
      || Object.keys(graph.files).some(file => graph.files[file] !== canonicalGraph.files[file])) {
    throw Error('Direct sky initialization canonical source drift');
  }
  const file = 'direct-sky-sun-prepare.wgsl';
  const prepare = graph.files[file];
  const main = functionRange(prepare, 'directMain').text;
  const scatter = functionRange(prepare, 'directSkyPrepareScatter').text;
  if (main !== preparationPrefix + preparationTail || scatter !== scatterPrefix + scatterTail
      || functionRange(prepare, 'directSkyStoreSolar').text !== skySolarStore
      || (scatter.match(/directStageRecords\[/g) || []).length !== 1
      || (scatter.match(/directSkyStoreSolar\(/g) || []).length !== 1) {
    throw Error('Direct sky initialization producer source drift');
  }
  const bodyFile = 'direct-sky-sun-body.wgsl';
  const body = graph.files[bodyFile];
  const aliases = ['direct-sky-view-body.wgsl', bodyFile, 'direct-shadow-body.wgsl',
    'direct-sun-shadow-body.wgsl', 'direct-solar-air-body.wgsl'];
  if (aliases.some(name => graph.files[name] !== body)) {
    throw Error('Direct sky initialization body alias drift');
  }
  const files = {...graph.files, [file]:prepare.replace(skyQueryClear, '')};
  for (const name of aliases) files[name] = body.replace(skyBodyPhaseOne, maskedSkyBodyPhaseOne);
  return {...graph, files, manifest:{...graph.manifest,
    skyQueryInitialization:Object.freeze({version:1, resetQueries:false, expectedMaskGuard:true})}};
}

export function auditDirectSkyQueryInitialization(graph) {
  const prepare = graph?.files?.['direct-sky-sun-prepare.wgsl'];
  const body = graph?.files?.['direct-sky-sun-body.wgsl'];
  const policy = graph?.manifest?.queryStorageInitialization;
  if (graph?.manifest?.bytesPerPixel !== 464 || policy?.version !== 1
      || policy.primaryQueries !== false || policy.sunQueries !== false
      || typeof prepare !== 'string' || prepare.split(skyQueryClear).length !== 2
      || typeof body !== 'string' || body.split(skyBodyPhaseOne).length !== 2) {
    throw Error('Direct sky initialization audit source drift');
  }
  return Object.freeze({safeToRemoveWholeClear: false,
    reason: 'Uncounted stale state=1 lanes read origin before any current-invocation write.'});
}
