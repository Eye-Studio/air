import {assembleBodyQueryModule, buildBodyQueryStage, bodyQueryProtocolWGSL,
  bodyQueryProtocolLayouts} from './body-query-stage.mjs';
import {createAdmittedSkyFieldConsumerWGSL} from './admitted-sky-field.mjs';

const MAX_PIXELS = 4096, MAX_LANES = MAX_PIXELS * 4;
const buffer = (binding, type, minBindingSize) => ({binding, visibility:4, buffer:{type, minBindingSize}});
function once(source, before, after) {
  if (source.split(before).length !== 2) throw Error(`Indirect continuation source drift: ${before}`);
  return source.replace(before, after);
}
const tile = `
struct IndirectSkyTile { origin:vec2u, size:vec2u, tag:u32, pad0:u32, pad1:u32, pad2:u32 }
@group(2) @binding(8) var<uniform> indirectSkyTile:IndirectSkyTile;
// WGSL reserves meta; metadata is the ABI's meta lane, not an extra field.
struct IndirectSkyPixel { diffuse:vec4f, staged:vec4f, metadata:vec4u }
struct IndirectSkyLane { origin:vec4f, direction:vec4f, radiance:vec4f, metadata:vec4u, hitNormalT:vec4f, hitColorEmission:vec4f }
struct IndirectSkyState { pixels:array<IndirectSkyPixel,4096>, lanes:array<IndirectSkyLane,16384> }
fn indirectSkyTileValid()->bool {
  return indirectSkyTile.tag != 0u && indirectSkyTile.size.x > 0u && indirectSkyTile.size.y > 0u
    && indirectSkyTile.size.x <= 4096u && indirectSkyTile.size.y <= 4096u / indirectSkyTile.size.x
    && all(indirectSkyTile.origin <= vec2u(2147483647u) - indirectSkyTile.size);
}
fn indirectSkyFinite(v:vec4f)->bool { return all(abs(v) <= vec4f(3.402823466e38)); }
fn indirectSkyPixel(index:u32)->vec2i {
  return proPixelCoord(vec3u(indirectSkyTile.origin + vec2u(index % indirectSkyTile.size.x,index / indirectSkyTile.size.x),0u));
}
`;
const state = writable => `@group(3) @binding(4) var<storage,${writable ? 'read_write' : 'read'}> indirectSkyState:IndirectSkyState;\n`;
const deps = volume => `
@group(2) @binding(2) var<storage,read> indirectSkyViewResults:array<f32>;
@group(2) @binding(3) var<storage,read> indirectSkyViewReady:array<u32>;
@group(2) @binding(4) var<uniform> indirectSkyViewAdmission:BodyQueryAdmission;
${volume ? `@group(2) @binding(5) var<storage,read> indirectSkySunResults:array<f32>;
@group(2) @binding(6) var<storage,read> indirectSkySunReady:array<u32>;
@group(2) @binding(7) var<uniform> indirectSkySunAdmission:BodyQueryAdmission;` : ''}
`;
const admission = 'struct BodyQueryAdmission { count:u32, tag:u32, viewport:vec2u }\n';
const hitDeps = `
@group(2) @binding(9) var<storage,read> indirectSkyHitResults:array<f32>;
@group(2) @binding(10) var<storage,read> indirectSkyHitReady:array<u32>;
@group(2) @binding(11) var<uniform> indirectSkyHitAdmission:BodyQueryAdmission;
`;
const laneChecks = `
  if (!indirectSkyTileValid() || gid.y != 0u || gid.z != 0u) { return; }
  let lane = gid.x;
  if (lane >= indirectSkyTile.size.x * indirectSkyTile.size.y * 4u) { return; }
  let record = indirectSkyState.lanes[lane];
  if (record.metadata.x != indirectSkyTile.tag || record.metadata.y != 1u || record.metadata.z != 0u
    || !indirectSkyFinite(record.origin) || !indirectSkyFinite(record.direction)) { return; }
`;
const firstChecks = `
  if (indirectSkyViewAdmission.tag != indirectSkyTile.tag || any(indirectSkyViewAdmission.viewport != indirectSkyTile.size)
    || lane >= indirectSkyViewAdmission.count || lane >= arrayLength(&indirectSkyViewResults)
    || lane >= arrayLength(&indirectSkyViewReady)) { return; }
  if (indirectSkyViewReady[lane] != indirectSkyTile.tag || !(abs(indirectSkyViewResults[lane]) <= 3.402823466e38)) { return; }
`;

/** Source-only exact fallback graph. Hosts must implement the manifest's immutable
 * snapshots, poisoning, bounded dispatch and queue-fenced resource ownership. */
export function buildIndirectSkyContinuation({canonical, selector, sceneLayout, indirectLayout, fieldLayout, bodyRadius} = {}) {
  if (typeof canonical !== 'string' || !selector?.functionRange || !selector?.selectStageModuleSource
    || !selector?.maskStageComments || [sceneLayout, indirectLayout, fieldLayout].some(g => !Array.isArray(g?.entries)))
    throw TypeError('Canonical indirect source, selector and three layout descriptors required');
  if (/\bindirectSky\w*|\bIndirectSky\w*|@group\s*\(\s*[23]\s*\)/.test(selector.maskStageComments(canonical)))
    throw Error('Indirect continuation namespace/binding collision');
  const fn = name => selector.functionRange(canonical,name).text;
  const bounce = fn('secondaryBounceRadiance');
  if (!bounce.includes('return getDiffuseSkyColorAt(ro, rd);') || !bounce.includes('  return direct;')
    || /\blet sky\b|\* 1\.15/.test(bounce)) throw Error('Physical point-origin indirect required');
  const hit = once(bounce, 'fn secondaryBounceRadiance(ro: vec3f, rd: vec3f, h: Hit)',
    'fn indirectSkyHitRadiance(ro: vec3f, rd: vec3f, h: Hit)')
    .replace('  if (h.t < 0.0) {\n    return getDiffuseSkyColorAt(ro, rd);\n  }\n','');
  if (/getDiffuseSkyColor/.test(hit)) throw Error('Unexpected hit sky transport');
  once(hit,'  if (h.emission > 0.001) {\n    return h.color * h.emission;\n  }',
    '  if (h.emission > 0.001) {\n    return h.color * h.emission;\n  }');
  const hitFields = new Set([...hit.matchAll(/\bh\.([A-Za-z_]\w*)/g)].map(m=>m[1]));
  if (hitFields.size !== 4 || [...hitFields].some(n=>!['t','normal','color','emission'].includes(n)))
    throw Error('Deferred hit requires unsupported Hit fields');
  const hitGate = 'if (u.atmosphereParams.x > 0.5 && u.sunDirIntensity.w > 0.001 && sunDiff > 0.0001)';
  once(hit,hitGate,hitGate);
  const hitPosition = 'let pos = ro + rd * h.t;';
  const hitSun = 'let sunDir = normalize(u.sunDirIntensity.xyz);';
  const hitDiffuse = 'let sunDiff = max(dot(h.normal, sunDir), 0.0);';
  for (const line of [hitPosition,hitSun,hitDiffuse]) once(hit,line,line);
  let hitVisibility = once(fn('indirectSunVisibility'),
    'fn indirectSunVisibility(pos: vec3f, normal: vec3f, sunDir: vec3f)',
    'fn indirectSkyHitVisibility(pos: vec3f, normal: vec3f, sunDir: vec3f, lane:u32)');
  const hitRayOrigin = 'let ro = pos + normal * 0.045 + sunDir * 0.02;';
  once(hitVisibility,hitRayOrigin,hitRayOrigin);
  hitVisibility = once(hitVisibility,'intersectGravityBody(ro, sunDir)','indirectSkyHitResults[lane * 2u]');
  let hitOptical = once(fn('opticalDepthToSun'),
    'fn opticalDepthToSun(pos: vec3f, sunDir: vec3f, atmosphereRadius: f32, scaleHeight: f32)',
    'fn indirectSkyHitOpticalDepth(pos: vec3f, sunDir: vec3f, atmosphereRadius: f32, scaleHeight: f32, lane:u32)');
  const hitOpticalUp = 'let up = normalize(pos - uBodyCenter());';
  const hitOpticalRoot = 'intersectGravityBody(pos + up * SURFACE_RAY_BIAS, sunDir)';
  once(hitOptical,hitOpticalUp,hitOpticalUp);
  hitOptical = once(hitOptical,hitOpticalRoot,'indirectSkyHitResults[lane * 2u + 1u]');
  let hitAtmosphere = once(fn('sunAtmosphereColor'),'fn sunAtmosphereColor(pos: vec3f)',
    'fn indirectSkyHitAtmosphereColor(pos: vec3f, lane:u32)');
  hitAtmosphere = once(hitAtmosphere,'opticalDepthToSun(pos, sunDir, atmosphereRadius, scaleHeight)',
    'indirectSkyHitOpticalDepth(pos, sunDir, atmosphereRadius, scaleHeight, lane)');
  let hitResolved = once(hit,'fn indirectSkyHitRadiance(ro: vec3f, rd: vec3f, h: Hit)',
    'fn indirectSkyHitRadiance(ro: vec3f, rd: vec3f, h: Hit, lane:u32)');
  hitResolved = once(hitResolved,'indirectSunVisibility(pos, h.normal, sunDir)',
    'indirectSkyHitVisibility(pos, h.normal, sunDir, lane)');
  hitResolved = once(hitResolved,'sunAtmosphereColor(pos)','indirectSkyHitAtmosphereColor(pos, lane)');
  const admitted = createAdmittedSkyFieldConsumerWGSL({canonical,...selector,bodyRadius});
  let lookup = fnFrom(admitted, 'getDiffuseSkyColorAt');
  lookup = once(lookup,'fn getDiffuseSkyColorAt(origin: vec3f, rd: vec3f) -> vec3f',
    'fn indirectSkyLookup(origin: vec3f, rd: vec3f) -> vec4f');
  lookup = lookup.replaceAll('return getDiffuseSkyColorAtExact(origin, rd);','return vec4f(0.0);');
  const sampleStart = lookup.indexOf('  return diffuseSkyFieldSample(');
  if (sampleStart < 0 || !lookup.endsWith(';\n}')) throw Error('Admitted field return changed');
  lookup = lookup.slice(0,sampleStart) + '  return vec4f(' + lookup.slice(sampleStart+9,-3) + ', 1.0);\n}';
  // Keep the admitted domain declarations and shared interpolation/phase helpers.
  const fieldGlobals = admitted.slice(admitted.indexOf('struct DiffuseSkyFieldDomain'),
    admitted.indexOf('fn getDiffuseSkyColorAt(',admitted.indexOf('struct DiffuseSkyFieldDomain')));
  if (!fieldGlobals.startsWith('struct DiffuseSkyFieldDomain')) throw Error('Admitted field ABI changed');
  // The selector retains transitive callees from admitted as needed below.
  let path = fn('pathIndirect');
  for (const required of ['  for (var i = 0; i < 4; i = i + 1) {',
    '    let sampleDir = basis * pathCosineSample(pixel, tick, u32(i));',
    '    let sampleRo = pos + n * 0.045 + sampleDir * 0.015;',
    '    let h = traceScene(sampleRo, sampleDir);',
    '  let diffuseSurface = hit.color * clamp(1.0 - hit.reflectivity * 0.82, 0.12, 1.0);'])
    once(path,required,required);
  const loop = '    indirect = indirect + secondaryBounceRadiance(sampleRo, sampleDir, h);';
  path = once(path,'fn pathIndirect(ro: vec3f, rd: vec3f, hit: Hit, uv: vec2f) -> vec3f',
    'fn indirectSkyClassifyPath(ro: vec3f, rd: vec3f, hit: Hit, uv: vec2f, index:u32)');
  path = once(path,'return vec3f(0.0);','return;');
  path = once(path,'  var indirect = vec3f(0.0);',`  indirectSkyState.pixels[index].diffuse = vec4f(diffuseSurface,0.0);
  indirectSkyState.pixels[index].metadata.y = 1u;`);
  const trace = '    let h = traceScene(sampleRo, sampleDir);';
  path = once(path,trace,'');
  path = once(path,loop,`    let lane = index * 4u + u32(i);
    indirectSkyState.lanes[lane] = IndirectSkyLane(vec4f(sampleRo,0.0),vec4f(sampleDir,0.0),vec4f(0.0),
      vec4u(indirectSkyTile.tag,0u,0u,0u),vec4f(0.0),vec4f(0.0));`);
  path = once(path,'  return diffuseSurface * indirect * 0.25;','  return;');
  let entry = fn('indirectMain');
  entry = once(entry,'fn indirectMain(@builtin(global_invocation_id) gid: vec3u)',
    'fn indirectSkyClassifyMain(@builtin(global_invocation_id) gid: vec3u)');
  entry = once(entry,'  let pixel = proPixelCoord(gid);',`  if (!indirectSkyTileValid() || gid.y != 0u || gid.z != 0u) { return; }
  let index = gid.x;
  if (index >= indirectSkyTile.size.x * indirectSkyTile.size.y) { return; }
  indirectSkyState.pixels[index].metadata = vec4u(0u);
  let pixel = indirectSkyPixel(index);`);
  entry = once(entry,'  var color = staged.rgb;',`  if (!indirectSkyFinite(staged)) { return; }
  if (!indirectSkyFinite(vec4f(hit.normal,hit.t)) || !indirectSkyFinite(vec4f(hit.color,hit.reflectivity))
    || !indirectSkyFinite(vec4f(hit.roughness,hit.emission,hit.isRing,hit.isWater))) { return; }
  indirectSkyState.pixels[index] = IndirectSkyPixel(vec4f(0.0),staged,vec4u(indirectSkyTile.tag,0u,1u,0u));
  var color = staged.rgb;`);
  entry = once(entry,'color = color + pathIndirect(camPos, rd, hit, baseUv);','indirectSkyClassifyPath(camPos, rd, hit, baseUv, index);');
  entry = once(entry,'  textureStore(fxTemp, pixel, vec4f(color, atmosphereDist));','');
  const integral = fn('integrateAtmosphereSegmentAt');
  const bodyCall = 'intersectGravityBody(origin + localUp * SURFACE_RAY_BIAS, rd)';
  const sig = 'fn integrateAtmosphereSegmentAt(origin: vec3f, rd: vec3f, maxDist: f32, traceBody: bool)';
  const coefficientStart = integral.indexOf('  let betaR = ');
  if (coefficientStart < 0) throw Error('Canonical point coefficient block changed');
  let prefix = integral.slice(0,coefficientStart);
  for (const required of ['let stepLen = path / 12.0;',
    'for (var i = 0; i < 12; i = i + 1) {',
    'let fi = (f32(i) + 0.5) / 12.0;',
    'let samplePos = origin + rd * (pathStart + path * fi);']) once(integral,required,required);
  const atmosphereType = integral.includes(sig+' -> AtmosphereTransport') ? 'AtmosphereTransport' : 'vec4f';
  prefix = once(prefix,sig+' -> '+atmosphereType, 'fn indirectSkyPath(origin: vec3f, rd: vec3f, maxDist: f32, traceBody: bool, firstRoot:f32) -> vec2f');
  prefix = once(prefix,bodyCall,'firstRoot').replaceAll('return vec4f(0.0);','return vec2f(0.0);')
    .replaceAll('return AtmosphereTransport(vec3f(0.0), vec3f(1.0));','return vec2f(0.0);')+'  return vec2f(pathStart,path);\n}\n';
  let resolved = once(integral,sig,sig.replace('integrateAtmosphereSegmentAt','indirectSkyIntegral').replace('traceBody: bool)','traceBody: bool, lane:u32)'));
  resolved = once(resolved,bodyCall,'indirectSkyViewResults[lane]');
  resolved = once(resolved,'opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight)',
    'indirectSkyOpticalDepth(samplePos, sunDir, atmosphereRadius, scaleHeight, indirectSkySunResults[lane * 12u + u32(i)])');
  let optical = once(fn('opticalDepthToSun'),'fn opticalDepthToSun(pos: vec3f, sunDir: vec3f, atmosphereRadius: f32, scaleHeight: f32)',
    'fn indirectSkyOpticalDepth(pos: vec3f, sunDir: vec3f, atmosphereRadius: f32, scaleHeight: f32, blocked:f32)');
  optical = once(optical,'  let up = normalize(pos - uBodyCenter());\n','');
  optical = once(optical,'  let blocked = intersectGravityBody(pos + up * SURFACE_RAY_BIAS, sunDir);\n','');
  const groups = [structuredClone(sceneLayout),structuredClone(indirectLayout),{entries:[
    ...structuredClone(fieldLayout.entries),buffer(2,'read-only-storage',4),buffer(3,'read-only-storage',4),buffer(4,'uniform',16),
    buffer(5,'read-only-storage',4),buffer(6,'read-only-storage',4),buffer(7,'uniform',16),buffer(8,'uniform',32),
    buffer(9,'read-only-storage',4),buffer(10,'read-only-storage',4),buffer(11,'uniform',16)]}];
  const make = (id, extra, body, protocol = false, writable = false) => {
    const query = protocol ? bodyQueryProtocolLayouts({readiness:true,producer:true}) : [];
    const layouts = [...query,buffer(4,writable?'storage':'read-only-storage',MAX_PIXELS*48+MAX_LANES*96)];
    return {id,...assembleBodyQueryModule(canonical,selector,groups,
      (protocol ? bodyQueryProtocolWGSL({readiness:true,producer:true}) : admission)+tile+state(writable)+extra+body,
      `indirectSky${id[0].toUpperCase()+id.slice(1)}Main`,layouts)};
  };
  // Keep dependency helpers byte-identical; admission's renamed wrapper is the only new field policy.
  const helperNames = [...selector.maskStageComments(admitted).matchAll(/\bfn\s+(diffuseSky\w+)\s*\(/g)].map(m=>m[1]);
  const helpers = [...new Set(helperNames)].map(name=>fnFrom(admitted,name)).join('\n');
  const classify = make('classify',path,
    '@compute @workgroup_size(64,1,1)\n'+entry,false,true);
  const traceLane = make('traceLane',fieldGlobals+helpers+'\n'+lookup,`@compute @workgroup_size(64,1,1)
fn indirectSkyTraceLaneMain(@builtin(global_invocation_id) gid:vec3u) {
  if (!indirectSkyTileValid() || gid.y != 0u || gid.z != 0u) { return; }
  let lane = gid.x;
  if (lane >= indirectSkyTile.size.x * indirectSkyTile.size.y * 4u) { return; }
  let p = indirectSkyState.pixels[lane / 4u];
  if (p.metadata.x != indirectSkyTile.tag || p.metadata.y != 1u || p.metadata.z != 1u) { return; }
  let record = indirectSkyState.lanes[lane];
  if (record.metadata.x != indirectSkyTile.tag || record.metadata.y != 0u || record.metadata.z != 0u
    || !indirectSkyFinite(record.origin) || !indirectSkyFinite(record.direction)) { return; }
${once(trace,'traceScene(sampleRo, sampleDir)','traceScene(record.origin.xyz, record.direction.xyz)')}
  var value = vec4f(0.0);
  var needsSky = 0u;
  var complete = 1u;
  if (h.t < 0.0) {
    value = indirectSkyLookup(record.origin.xyz,record.direction.xyz);
    if (value.w == 0.0) { needsSky = 1u; complete = 0u; }
  } else {
    if (!indirectSkyFinite(vec4f(h.normal,h.t)) || !indirectSkyFinite(vec4f(h.color,h.emission))) { return; }
    if (h.emission > 0.001) { value = vec4f(h.color * h.emission,1.0); }
    else {
      needsSky = 2u; complete = 0u;
      indirectSkyState.lanes[lane].hitNormalT = vec4f(h.normal,h.t);
      indirectSkyState.lanes[lane].hitColorEmission = vec4f(h.color,h.emission);
    }
  }
  if (!indirectSkyFinite(value)) { return; }
  indirectSkyState.lanes[lane].radiance = value;
  indirectSkyState.lanes[lane].metadata = vec4u(indirectSkyTile.tag,needsSky,complete,0u);
}`,false,true);
  const hitChecks = `
  if (!indirectSkyTileValid() || gid.y != 0u || gid.z != 0u) { return; }
  let lane = gid.x;
  if (lane >= indirectSkyTile.size.x * indirectSkyTile.size.y * 4u) { return; }
  let p = indirectSkyState.pixels[lane / 4u];
  if (p.metadata.x != indirectSkyTile.tag || p.metadata.y != 1u || p.metadata.z != 1u) { return; }
  let record = indirectSkyState.lanes[lane];
  if (record.metadata.x != indirectSkyTile.tag || record.metadata.y != 2u || record.metadata.z != 0u
    || !indirectSkyFinite(record.origin) || !indirectSkyFinite(record.direction)
    || !indirectSkyFinite(record.hitNormalT) || !indirectSkyFinite(record.hitColorEmission)
    || record.hitNormalT.w < 0.0 || record.hitColorEmission.w > 0.001) { return; }
  var h = makeHit();
  h.t = record.hitNormalT.w; h.normal = record.hitNormalT.xyz;
  h.color = record.hitColorEmission.xyz; h.emission = record.hitColorEmission.w;
  let ro = record.origin.xyz; let rd = record.direction.xyz;
  ${hitPosition}
  ${hitSun}
  ${hitDiffuse}
`;
  const hitGather = make('hitGather','',`@compute @workgroup_size(64,1,1)
fn indirectSkyHitGatherMain(@builtin(global_invocation_id) gid:vec3u) {
${hitChecks}
  ${hitGate} {
    if (bodyQueryAdmission.tag != indirectSkyTile.tag || any(bodyQueryAdmission.viewport != indirectSkyTile.size)
      || lane >= bodyQueryAdmission.count / 2u || lane >= arrayLength(&bodyQueries) / 2u
      || lane >= arrayLength(&bodyQueryReady) / 2u) { return; }
    let normal = h.normal;
    ${hitRayOrigin}
    ${hitOpticalUp}
    let opticalOrigin = pos + up * SURFACE_RAY_BIAS;
    if (!indirectSkyFinite(vec4f(ro,0.0)) || !indirectSkyFinite(vec4f(opticalOrigin,0.0))
      || !indirectSkyFinite(vec4f(sunDir,0.0))) { return; }
    bodyQueries[lane * 2u].origin = ro; bodyQueries[lane * 2u].direction = sunDir;
    bodyQueries[lane * 2u + 1u].origin = opticalOrigin; bodyQueries[lane * 2u + 1u].direction = sunDir;
    bodyQueryReady[lane * 2u] = indirectSkyTile.tag; bodyQueryReady[lane * 2u + 1u] = indirectSkyTile.tag;
  }
}`,true);
  const hitResolve = make('hitResolve',hitDeps+hitVisibility+'\n'+hitOptical+'\n'+hitAtmosphere+'\n'+hitResolved,`@compute @workgroup_size(64,1,1)
fn indirectSkyHitResolveMain(@builtin(global_invocation_id) gid:vec3u) {
${hitChecks}
  ${hitGate} {
    if (indirectSkyHitAdmission.tag != indirectSkyTile.tag || any(indirectSkyHitAdmission.viewport != indirectSkyTile.size)
      || lane >= indirectSkyHitAdmission.count / 2u || lane >= arrayLength(&indirectSkyHitResults) / 2u
      || lane >= arrayLength(&indirectSkyHitReady) / 2u) { return; }
    for (var j = 0u; j < 2u; j = j + 1u) {
      let slot = lane * 2u + j;
      if (indirectSkyHitReady[slot] != indirectSkyTile.tag || !(abs(indirectSkyHitResults[slot]) <= 3.402823466e38)) { return; }
    }
  }
  let value = vec4f(indirectSkyHitRadiance(ro,rd,h,lane),1.0);
  if (!indirectSkyFinite(value)) { return; }
  indirectSkyState.lanes[lane].radiance = value;
  indirectSkyState.lanes[lane].metadata = vec4u(indirectSkyTile.tag,0u,1u,0u);
}`,false,true);
  const viewGather = make('viewGather','',`@compute @workgroup_size(64,1,1)
fn indirectSkyViewGatherMain(@builtin(global_invocation_id) gid:vec3u) {
${laneChecks}
  if (bodyQueryAdmission.tag != indirectSkyTile.tag || any(bodyQueryAdmission.viewport != indirectSkyTile.size)
    || lane >= bodyQueryAdmission.count || lane >= arrayLength(&bodyQueries) || lane >= arrayLength(&bodyQueryReady)) { return; }
  let origin = record.origin.xyz;
  let queryOrigin = origin + normalize(origin - uBodyCenter()) * SURFACE_RAY_BIAS;
  if (!indirectSkyFinite(vec4f(queryOrigin,0.0))) { return; }
  bodyQueries[lane].origin = queryOrigin; bodyQueries[lane].direction = record.direction.xyz;
  bodyQueryReady[lane] = indirectSkyTile.tag;
}`,true);
  const volumeGather = make('volumeGather',deps(false)+prefix,`@compute @workgroup_size(64,1,1)
fn indirectSkyVolumeGatherMain(@builtin(global_invocation_id) gid:vec3u) {
${laneChecks}${firstChecks}
  if (bodyQueryAdmission.tag != indirectSkyTile.tag || any(bodyQueryAdmission.viewport != indirectSkyTile.size)
    || lane >= bodyQueryAdmission.count / 12u || lane >= arrayLength(&bodyQueries) / 12u
    || lane >= arrayLength(&bodyQueryReady) / 12u) { return; }
  let origin = record.origin.xyz; let rd = record.direction.xyz;
  let pathInfo = indirectSkyPath(origin,rd,-1.0,true,indirectSkyViewResults[lane]);
  if (!(pathInfo.y > 0.0001)) { return; }
  let pathStart = pathInfo.x; let path = pathInfo.y;
  let sunDir = normalize(u.sunDirIntensity.xyz);
  for (var i = 0; i < 12; i = i + 1) {
    let fi = (f32(i) + 0.5) / 12.0;
    let samplePos = origin + rd * (pathStart + path * fi);
    let up = normalize(samplePos - uBodyCenter());
    let queryOrigin = samplePos + up * SURFACE_RAY_BIAS;
    if (!indirectSkyFinite(vec4f(queryOrigin,0.0)) || !indirectSkyFinite(vec4f(sunDir,0.0))) { return; }
    let slot = lane * 12u + u32(i);
    bodyQueries[slot].origin = queryOrigin; bodyQueries[slot].direction = sunDir;
    bodyQueryReady[slot] = indirectSkyTile.tag;
  }
}`,true);
  const resolve = make('resolve',deps(true)+prefix+optical+'\n'+resolved,`@compute @workgroup_size(64,1,1)
fn indirectSkyResolveMain(@builtin(global_invocation_id) gid:vec3u) {
  if (!indirectSkyTileValid() || gid.y != 0u || gid.z != 0u) { return; }
  let index = gid.x;
  if (index >= indirectSkyTile.size.x * indirectSkyTile.size.y) { return; }
  let pixel = indirectSkyPixel(index); let dims = textureDimensions(fxTemp);
  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }
  let p = indirectSkyState.pixels[index];
  if (p.metadata.x != indirectSkyTile.tag || p.metadata.z != 1u || p.metadata.y > 1u
    || !indirectSkyFinite(p.staged) || !indirectSkyFinite(p.diffuse)) { return; }
  var color = p.staged.rgb;
  if (p.metadata.y == 1u) {
    var indirect = vec3f(0.0);
    for (var i = 0u; i < 4u; i = i + 1u) {
      let lane = index * 4u + i; let record = indirectSkyState.lanes[lane];
      if (record.metadata.x != indirectSkyTile.tag || record.metadata.y > 1u || record.metadata.z > 1u
        || !indirectSkyFinite(record.origin) || !indirectSkyFinite(record.direction)) { return; }
      var radiance = record.radiance.rgb;
      if (record.metadata.y == 1u && record.metadata.z == 0u) {
${firstChecks}
        let pathInfo = indirectSkyPath(record.origin.xyz,record.direction.xyz,-1.0,true,indirectSkyViewResults[lane]);
        if (pathInfo.y > 0.0001) {
          if (indirectSkySunAdmission.tag != indirectSkyTile.tag || any(indirectSkySunAdmission.viewport != indirectSkyTile.size)
            || lane >= indirectSkySunAdmission.count / 12u || lane >= arrayLength(&indirectSkySunResults) / 12u
            || lane >= arrayLength(&indirectSkySunReady) / 12u) { return; }
          for (var j = 0u; j < 12u; j = j + 1u) {
            let slot = lane * 12u + j;
            if (indirectSkySunReady[slot] != indirectSkyTile.tag || !(abs(indirectSkySunResults[slot]) <= 3.402823466e38)) { return; }
          }
        }
        radiance = indirectSkyIntegral(record.origin.xyz,record.direction.xyz,-1.0,true,lane).${atmosphereType==='AtmosphereTransport'?'scatter':'rgb'};
      } else if (record.metadata.y != 0u || record.metadata.z != 1u || !indirectSkyFinite(record.radiance)) { return; }
      if (!indirectSkyFinite(vec4f(radiance,0.0))) { return; }
      indirect = indirect + radiance;
    }
    color = color + p.diffuse.rgb * indirect * 0.25;
  }
  if (!indirectSkyFinite(vec4f(color,p.staged.a))) { return; }
  textureStore(fxTemp,pixel,vec4f(color,p.staged.a));
}`);
  const root = buildBodyQueryStage(canonical,selector,[structuredClone(sceneLayout),{entries:[]},{entries:[]}],{readiness:true});
  const stages = [classify,traceLane,hitGather,{...root,id:'hitRoot'},hitResolve,
    viewGather,{...root,id:'viewRoot'},volumeGather,{...root,id:'sunRoot'},resolve];
  if (/\b(?:traceScene\w*|indirectSkyHitRadiance|indirectSkyLookup|intersectGravityBody|opticalDepthToSun)\s*\(/.test(classify.code))
    throw Error('Classify retains tracing or lighting closure');
  if (/\b(?:indirectSunVisibility|indirectSkyHitRadiance|sunAtmosphereColor|opticalDepthToSun)\s*\(/.test(traceLane.code))
    throw Error('Trace lane retains hit lighting closure');
  for (const stage of stages) {
    const entries = stage.bindGroups.flatMap(g=>g.entries);
    stage.storageBuffers = entries.filter(e=>e.buffer && e.buffer.type !== 'uniform').length;
    stage.storageTextures = entries.filter(e=>e.storageTexture).length;
    if (stage.storageBuffers > 8 || stage.storageTextures > 6) throw Error(`Continuation resource budget: ${stage.id}`);
    if (['hitGather','hitResolve','viewGather','volumeGather','resolve'].includes(stage.id)
      && /\bintersectGravityBody\s*\(/.test(stage.code)) throw Error('Continuation retains body traversal');
    const prefix = stage.id.startsWith('hit') ? 'hit' : stage.id === 'sunRoot' || stage.id === 'volumeGather' ? 'sun' : 'view';
    stage.resources = Object.fromEntries(stage.bindGroups.flatMap((g,i)=>g.entries.map(e=>[`${i}:${e.binding}`,
      i===0?`scene:${e.binding}`:i===1?`indirect:${e.binding}`:i===3?
        ({0:prefix+'Queries',1:prefix+'Results',2:prefix+'Ready',3:prefix+'Admission',4:'state'})[e.binding]:
        ({0:'field',1:'domain',2:'viewResults',3:'viewReady',4:'viewAdmission',5:'sunResults',6:'sunReady',7:'sunAdmission',8:'tile',
          9:'hitResults',10:'hitReady',11:'hitAdmission'})[e.binding]])));
  }
  return {stages,manifest:{order:stages.map(s=>s.id),maxPixels:MAX_PIXELS,maxLanes:MAX_LANES,
    state:{binding:'3:4',bytes:MAX_PIXELS*48+MAX_LANES*96,pixelStride:48,laneStride:96,laneOffset:MAX_PIXELS*48,
      pixelFields:{diffuse:0,staged:16,meta:32},laneFields:{origin:0,direction:16,radiance:32,meta:48,hitNormalT:64,hitColorEmission:80},
      pixelMeta:['tag','activeGI','validOutput','reserved'],laneMeta:['tag','needsSky','completed','reserved'],
      laneStates:{pendingTrace:[0,0],exactFallback:[1,0],deferredHit:[2,0],completed:[0,1]},
      laneStateSemantics:'classify writes pendingTrace; traceLane publishes miss/emission or deferredHit; hitResolve completes deferredHit.'},
    tile:{binding:'2:8',bytes:32,origin:'view-local pixels',fields:{origin:0,size:8,tag:16}},
    queries:{stride:32,originOffset:0,directionOffset:16,resultStride:4,readyStride:4,admissionBytes:16,
      maxView:MAX_LANES,maxSun:MAX_LANES*12,maxHit:MAX_LANES*2,
      hitSlots:['indirectSunVisibility biased origin','opticalDepthToSun biased origin'],
      hitPolicy:'Conservatively require both roots for the canonical lit gate; no roots required when that gate is false.',
      units:'render-relative metres; F32 metric root, finite negative miss',
      distinctBuffers:['viewQueries','viewResults','viewReady','viewAdmission','sunQueries','sunResults','sunReady','sunAdmission',
        'hitQueries','hitResults','hitReady','hitAdmission'],
      readiness:'Nonzero matching request tag; NOT completion. Separate ordered root dispatch establishes completion.'},
    dependencies:{classify:[],traceLane:['classify'],hitGather:['traceLane'],hitRoot:['hitGather'],hitResolve:['hitRoot','traceLane'],
      viewGather:['traceLane','hitResolve'],viewRoot:['viewGather'],volumeGather:['viewRoot'],sunRoot:['volumeGather'],resolve:['classify','traceLane','hitResolve','viewRoot','sunRoot']},
    dispatch:{classify:'ceil(pixels/64)',traceLane:'ceil(4*pixels/64)',hitGather:'ceil(4*pixels/64)',hitRoot:'ceil(8*pixels/64)',
      hitResolve:'ceil(4*pixels/64)',viewGather:'ceil(4*pixels/64)',viewRoot:'ceil(4*pixels/64)',volumeGather:'ceil(4*pixels/64)',sunRoot:'ceil(48*pixels/64)',resolve:'ceil(pixels/64)'},
    bindings:Object.fromEntries(stages.map(s=>[s.id,s.resources])),rootPipelineReuse:['hitRoot','viewRoot','sunRoot'],
    hostRequirements:['Immutable scene, camera/F64 render origin, field/domain and tile snapshots until queue completion.',
      'Fresh nonzero tag per execution; zero state metadata/readiness and NaN-poison roots/output before execution.',
      'Allocate full fixed state; count=view lanes, hit pairs or Sun slots, viewport=tile.size; dispatch bounded by max counts.',
      'Separate ordered dispatches; no publication of missing/stale/nonfinite dependencies. Discard entire failed encoder.',
      'Queue-fence all resources before reuse/disposal; never alias hit/view/Sun buffers or input/output images.',
      'G0 retains actual terrain/relief and canonical camera precision reference; G1 formats/layout unchanged.',
      'G2 field is phase-free RGBA32F unfilterable texture plus exact admitted 80B domain. No new domain qualification.'],
    activation:'Source-only prototype; no host activation, GPU compilation/execution, numeric, visual or performance acceptance.'}};

  function fnFrom(source,name) { return selector.functionRange(source,name).text; }
}
