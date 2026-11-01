import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { readFrame75AtmosphereCapture } from './authenticated-atmosphere-capture.mjs';

const ROOT = resolve(import.meta.dirname, '..'), ENTRY = 'parentCallerMain';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const FILENAME = 'specular-solar-lighting.wgsl';
const SCOPE = 'Actual frame75 SKY camera-body, front-facing gravity-surface Sun body and Expand body queries with full terrain/masking. Not full sky radiance, scene/FPS or automatic acceptance of changed distances.';

async function loadBuilders() {
  const context = { window: {} }; vm.createContext(context);
  for (const file of ['wgsl-module-selector.js', 'ray-relief-directional.js']) {
    vm.runInContext(await readFile(join(ROOT, 'shaders/webgpu', file), 'utf8'), context);
  }
  return context.window;
}

function selectProbe(selector, source) {
  let code = selector.selectStageModuleSource(source, ENTRY), masked = selector.maskStageComments(code);
  const declarations = [...masked.matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)\s*var(?:<[^>]+>)?\s+([A-Za-z_]\w*)\s*:[^;]+;/g)];
  let uses = masked;
  for (const d of [...declarations].reverse()) uses = uses.slice(0, d.index) + uses.slice(d.index + d[0].length);
  for (const d of [...declarations].reverse()) if (!new RegExp('\\b' + d[3] + '\\b').test(uses)) code = code.slice(0, d.index) + code.slice(d.index + d[0].length);
  const bindings = [...selector.maskStageComments(code).matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)/g)].map(m => m[1] + ':' + m[2]).sort();
  if (JSON.stringify(bindings) !== JSON.stringify(['0:0', '0:16', '0:18', '3:0', '3:1'])) throw Error('Parent caller resource closure');
  return code;
}

export async function buildParentCallerKernels(source) {
  if (typeof source !== 'string' || source.length > 2 * 1024 * 1024) throw TypeError('Captured Solar source required');
  const owner = await loadBuilders(), selector = owner.EngineWgslModuleSelector;
  if (/@group\s*\(\s*3\s*\)|parentCaller/.test(selector.maskStageComments(source))) throw Error('Parent caller collision');
  const sky = selector.functionRange(source, 'getSkyColorInternal').text;
  const optical = selector.functionRange(source, 'opticalDepthToSun').text;
  if (!sky.includes('intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd)')
      || !optical.includes('intersectGravityBody(pos + up * SURFACE_RAY_BIAS, sunDir)')
      || source.split('const SURFACE_RAY_BIAS = 2.0;').length !== 2) throw Error('Parent caller origin policy drift');
  const derived = owner.EngineReliefDirectionalBuilder.applySolarParentERPDirectionalGraph({
    manifest: { entryPoint: 'specularMain', recordType: 'SpecularCompactPixel', primaryWater: false },
    files: { [FILENAME]: source },
  }, selector.functionRange).files[FILENAME];
  const entry = `
struct ParentCallerQuery { origin:vec4f, direction:vec4f, seedNormal:vec4f, info:vec4f }
@group(3) @binding(0) var<storage,read> parentCallerQueries:array<ParentCallerQuery>;
@group(3) @binding(1) var<storage,read_write> parentCallerOutput:array<vec4f>;
@compute @workgroup_size(32)
fn ${ENTRY}(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=arrayLength(&parentCallerQueries)){return;}
 let q=parentCallerQueries[id.x];var ro=q.origin.xyz;var rd=q.direction.xyz;
 if(q.info.x==0.0){ro=uCamPos()+normalize(uCamPos()-uBodyCenter())*SURFACE_RAY_BIAS;}
 if(q.info.x==1.0){
  let pos=q.origin.xyz+q.direction.xyz*q.seedNormal.x;
  ro=pos+normalize(pos-uBodyCenter())*SURFACE_RAY_BIAS;rd=normalize(u.sunDirIntensity.xyz);
 }
 let body=intersectGravityBody(ro,rd);
 var field=0.0;if(body>0.0){field=globalReliefField(ro+rd*body);}
 let terrain=intersectTerrainPatch(ro,rd,terrainExplicitRayMinT(ro),1.e12).x;
 parentCallerOutput[id.x*2u]=vec4f(body,field,terrain,length(rd));
 parentCallerOutput[id.x*2u+1u]=vec4f(q.info.xy,f32(id.x),1234.0);
}`;
  return { code: selectProbe(selector, source + entry), comparisonCode: selectProbe(selector, derived + entry), entryPoint: ENTRY };
}

export async function buildParentSkySunKernels(source) {
  // Validate the same actual SKY/optical caller policy without changing the
  // already executed initial-query kernel bytes.
  await buildParentCallerKernels(source);
  const owner = await loadBuilders(), selector = owner.EngineWgslModuleSelector;
  const integration = selector.functionRange(source, 'integrateAtmosphereSegment').text;
  let pin = 2166136261;
  for (const ch of integration) pin = Math.imul(pin ^ ch.charCodeAt(0), 16777619) >>> 0;
  if (pin !== 0xc937d669) throw Error('Captured atmosphere integration policy drift');
  const derived = owner.EngineReliefDirectionalBuilder.applySolarParentERPDirectionalGraph({
    manifest: { entryPoint: 'specularMain', recordType: 'SpecularCompactPixel', primaryWater: false },
    files: { [FILENAME]: source },
  }, selector.functionRange).files[FILENAME];
  const entry = `
struct ParentCallerQuery { origin:vec4f, direction:vec4f, seedNormal:vec4f, info:vec4f }
@group(3) @binding(0) var<storage,read> parentCallerQueries:array<ParentCallerQuery>;
@group(3) @binding(1) var<storage,read_write> parentCallerOutput:array<vec4f>;
@compute @workgroup_size(32)
fn ${ENTRY}(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=arrayLength(&parentCallerQueries)){return;}
 let q=parentCallerQueries[id.x];let localUp=normalize(uCamPos()-uBodyCenter());
 let sunDir=normalize(u.sunDirIntensity.xyz);
 var pos=uCamPos()+localUp*SURFACE_RAY_BIAS;
 if(q.info.x==3.0){
  let atmosphereThickness=max(BODY_ATMOSPHERE_THICKNESS*u.atmosphereColor.x,0.1);
  let atmosphereRadius=uGravityBodyRadius()+atmosphereThickness;
  let range=intersectGravityBodyShellRange(uCamPos(),q.direction.xyz,atmosphereRadius);
  let pathStart=max(range.x,0.0);var pathEnd=range.y;
  if(q.seedNormal.x>0.0){pathEnd=min(pathEnd,q.seedNormal.x);}
  let path=max(pathEnd-pathStart,0.0);
  if(path<=0.0001){
   parentCallerOutput[id.x*2u]=vec4f(-2.0,0.0,-2.0,length(sunDir));
   parentCallerOutput[id.x*2u+1u]=vec4f(q.info.xy,f32(id.x),1234.0);return;
  }
  let fi=(q.info.z+0.5)/12.0;
  pos=uCamPos()+q.direction.xyz*(pathStart+path*fi);
 }
 // opticalDepthToSun adds its OWN radial bias, including cameraSun's second bias.
 let ro=pos+normalize(pos-uBodyCenter())*SURFACE_RAY_BIAS;
 let body=intersectGravityBody(ro,sunDir);
 var field=0.0;if(body>0.0){field=globalReliefField(ro+sunDir*body);}
 let terrain=intersectTerrainPatch(ro,sunDir,terrainExplicitRayMinT(ro),1.e12).x;
 parentCallerOutput[id.x*2u]=vec4f(body,field,terrain,length(sunDir));
 parentCallerOutput[id.x*2u+1u]=vec4f(q.info.xy,f32(id.x),1234.0);
}`;
  return { code: selectProbe(selector, source + entry), comparisonCode: selectProbe(selector, derived + entry), entryPoint: ENTRY };
}

export async function buildParentSolarCallerFixture(compressed) {
  if (!(compressed instanceof Uint8Array) || compressed.length > 128 * 1024 * 1024) throw TypeError('Bounded compressed frame75 required');
  const decoded = new Uint8Array(gunzipSync(compressed, { maxOutputLength: 128 * 1024 * 1024 }));
  const capture = readFrame75AtmosphereCapture(decoded), { sections, metadata } = capture;
  const layouts = metadata.manifest.layouts, stride = layouts.SpecularCompactPixel.stride;
  if (stride !== 384) throw Error('Compact caller record stride');
  const member = (type, name) => {
    const result = layouts[type].members.find(m => m.name === name)?.offset;
    if (!Number.isSafeInteger(result) || result < 0) throw Error('Caller layout member'); return result;
  };
  const tile = new DataView(sections.tile.buffer), width = tile.getUint32(8, true), height = tile.getUint32(12, true);
  if (!(width > 0 && height > 0 && width * height * stride <= sections.scratch.length)) throw Error('Caller tile extent');
  const scratch = new DataView(sections.scratch.buffer), u = new Float32Array(sections.uniforms.buffer);
  if (!(u[43] > .001 && u[44] > .5 && u[46] > .5)) throw Error('Captured atmospheric Sun caller disabled');
  const sun = Array.from(u.subarray(40, 43)), sunLength = Math.hypot(...sun);
  const rows = [[], [], []], queries = [[], [], []];
  const leafOffset = member('SpecularCompactPixel', 'leaf'), baseOffset = member('SpecularCompactPixel', 'base');
  const hitOffset = leafOffset + member('SpecularContinuationLeaf', 'hit');
  for (let index = 0; index < width * height; index++) {
    const start = index * stride, read = offset => scratch.getFloat32(start + offset, true);
    if (read(member('SpecularCompactPixel', 'isSpecular')) < .5
        || read(member('SpecularCompactPixel', 'usePassThrough')) > .5
        || read(baseOffset + member('SpecularStageBase', 'applyReflection')) < .5) continue;
    const t = read(hitOffset + member('Hit', 't'));
    const surface = t >= 0 && read(leafOffset + member('SpecularContinuationLeaf', 'useShaded')) > .5
      && read(hitOffset + member('Hit', 'isGravityBody')) > .5 && read(hitOffset + member('Hit', 'emission')) <= .001;
    if (!(t < 0) && !surface) continue;
    const vec = offset => [0, 4, 8].map(k => read(offset + k));
    const origin = vec(leafOffset + member('SpecularContinuationLeaf', 'ro'));
    const direction = vec(leafOffset + member('SpecularContinuationLeaf', 'rd'));
    const normal = surface ? vec(hitOffset + member('Hit', 'normal')) : [0, 0, 0];
    if (![t, ...origin, ...direction, ...normal].every(Number.isFinite) || !(Math.hypot(...direction) > 0)) throw Error('Nonfinite caller record');
    if (surface && !(normal.reduce((sum, v, i) => sum + v * sun[i] / sunLength, 0) > .001)) throw Error('Sun incidence outside established captured domain');
    for (const caller of surface ? [1, 2] : [0]) {
      rows[caller].push(...origin, 0, ...direction, 0, t, ...normal, caller, index, 0, 0);
      queries[caller].push({ caller, index });
    }
  }
  const source = new TextDecoder('utf-8', { fatal: true }).decode(sections.solar);
  const kernels = await buildParentCallerKernels(source);
  const counts = rows.map(row => row.length / 16);
  if (JSON.stringify(counts) !== JSON.stringify([913, 3418, 3418])) throw Error('Authenticated caller selection drift');
  const queryValues = Float32Array.from(rows.flat()), count = queryValues.length / 16;
  const inputs = { uniforms: sections.uniforms, relief: sections.relief, terrain: sections.terrain, queries: new Uint8Array(queryValues.buffer) };
  const fixture = { schema: 1, ...kernels,
    buffers: Object.keys(inputs).map(id => ({ id, path: id + '.bin', kind: id === 'uniforms' ? 'uniform' : 'storage' }))
      .concat({ id: 'output', size: count * 32, kind: 'storage' }),
    groups: [[{ binding: 0, buffer: 'uniforms' }, { binding: 16, buffer: 'terrain' }, { binding: 18, buffer: 'relief' }], [], [],
      [{ binding: 0, buffer: 'queries' }, { binding: 1, buffer: 'output' }]],
    dispatch: [Math.ceil(count / 32), 1, 1], output: 'output', outputBytes: count * 32,
    completion: { strideWords: 8, offsetWords: 7, value: 1150959616 } };
  const receipt = { schema: 1, count, queries: queries.flat(), scope: SCOPE, captureSHA256: capture.captureSHA256,
    frameSerial: metadata.frameSerial, tileIndex: metadata.tileIndex, terrainVersion: metadata.terrainVersion,
    codeSHA256: sha(kernels.code), comparisonCodeSHA256: sha(kernels.comparisonCode),
    fixtureSHA256: sha(JSON.stringify(fixture)), inputSHA256: Object.fromEntries(Object.entries(inputs).map(([name, bytes]) => [name, sha(bytes)])) };
  return { fixture, receipt, inputs, capturedSource: source };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [file, destination, ...extra] = process.argv.slice(2);
  if (!file || !destination || extra.length) throw Error('Usage: parent-solar-caller-fixture.mjs frame75.airatm.gz NEW-directory');
  const built = await buildParentSolarCallerFixture(await readFile(resolve(file))), out = resolve(destination);
  await mkdir(out);
  for (const [id, bytes] of Object.entries(built.inputs)) await writeFile(join(out, id + '.bin'), bytes, { flag: 'wx' });
  await writeFile(join(out, 'fixture.json'), JSON.stringify(built.fixture), { flag: 'wx' });
  await writeFile(join(out, 'receipt.json'), JSON.stringify(built.receipt), { flag: 'wx' });
  console.log(JSON.stringify({ count: built.receipt.count, codeSHA256: built.receipt.codeSHA256,
    comparisonCodeSHA256: built.receipt.comparisonCodeSHA256, scope: SCOPE }));
}
