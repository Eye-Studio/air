import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { createPlanetSectorCover, packPlanetSectorCoverView } from '../engine/terrain/planet-sector-cover.mjs';
import { createPlanetSectorCoverWGSL } from '../shaders/webgpu/planet-sector-cover.mjs';
import { executeGpuBufferFixture, readExecutedGpuBufferFixture } from './gpu-fixture-execution.mjs';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const MARKER = 0x53464331;
async function bounded(path, limit) {
  if ((await stat(path)).size > limit) throw Error('Captured input byte budget');
  const bytes = await readFile(path); if (bytes.length > limit) throw Error('Captured input byte budget'); return bytes;
}
export function installCurrentReliefModule(historical, current, functionRange) {
  let source = historical; const replaced = [];
  for (const match of current.matchAll(/fn (\w+)\(/g)) {
    if (!source.includes('fn ' + match[1] + '(')) continue;
    const a = functionRange(current, match[1]), b = functionRange(source, match[1]);
    if (a.text !== b.text) replaced.push(match[1]);
    source = source.slice(0, b.start) + source.slice(b.end);
  }
  // Install the complete module, including NEW helpers, types and constants.
  for (const match of current.matchAll(/struct (\w+)\s*\{[^}]*\}/g)) {
    source = source.replace(new RegExp('struct ' + match[1] + '\\s*\\{[^}]*\\}'), '');
  }
  for (const match of current.matchAll(/const (\w+)\s*:[^;]+;/g)) {
    source = source.replace(new RegExp('const ' + match[1] + '\\s*:[^;]+;'), '');
  }
  source = source.replace(/@group\(0\)\s*@binding\(18\)\s*var<storage,\s*read>\s*globalRelief:\s*array<f32>;/, '');
  return { source: source + current, replaced };
}
export async function createPlanetSectorFieldFixture(inputDirectory, { omitQuery = false } = {}) {
  const inputs = {};
  for (const name of ['receipt.json', 'original.json', 'relief.bin', 'uniforms.bin', 'leaves.bin']) {
    inputs[name] = await bounded(join(inputDirectory, name), name === 'relief.bin' ? 64 * 1024 * 1024 : 4 * 1024 * 1024);
  }
  const receipt = JSON.parse(inputs['receipt.json']), original = JSON.parse(inputs['original.json']);
  if (sha(original.code) !== receipt.codeSHA256?.original || receipt.capability?.kind !== 'single-point-v3/parent-v1'
    || receipt.actualSurfacePositions < 1 || receipt.actualSurfacePositions > 65536
    || receipt.syntheticGeographicCases !== 105 || inputs['uniforms.bin'].length !== 496
    || inputs['leaves.bin'].length !== receipt.actualSurfacePositions * 384) throw Error('Captured source identity/layout');
  const logical = receipt.capability.floatCount, relief = inputs['relief.bin'];
  if (!Number.isSafeInteger(logical) || relief.length !== logical * 4 + 64 || receipt.bindingPaddingBytes !== 64
    || relief.subarray(logical * 4).some(value => value !== 0)) throw Error('Logical source packet/padding');
  const packet = Float32Array.from({ length: logical }, (_, i) => relief.readFloatLE(i * 4));
  const radius = inputs['uniforms.bin'].readFloatLE((22 * 4 + 1) * 4);
  const context = { window: {} }; vm.createContext(context);
  for (const name of ['global-relief.js', 'wgsl-module-selector.js']) vm.runInContext(
    await readFile(new URL('../shaders/webgpu/' + name, import.meta.url), 'utf8'), context);
  const { functionRange, selectStageModuleSource } = context.window.EngineWgslModuleSelector;
  const current = context.window.EngineShaderChunks.webgpuRay.createGlobalReliefWGSL();
  const { source, replaced } = installCurrentReliefModule(original.code, current, functionRange);
  // Exact old uniform getter layouts remain mandatory; no guessed offsets.
  for (const text of ['fn uGravityBodyRadius() -> f32 { return u.characterParams.y; }',
    'fn uCamPos() -> vec3f { return u.camPosFov.xyz; }', 'fn uBodyCenter() -> vec3f { return u.bodyCenterRadius.xyz; }',
    'fn uCameraHeight() -> f32 { return u.bodyCenterRadius.w; }']) if (!source.includes(text)) throw Error('Captured uniform getter drift');
  const count = receipt.actualSurfacePositions + 35 + 22;
  const up = [packet[packet[15] + 16], packet[packet[15] + 17], packet[packet[15] + 18]];
  const dominant = Math.max(...up.map(Math.abs));
  const face = Math.abs(up[2]) === dominant ? up[2] >= 0 ? 'pz' : 'nz' : Math.abs(up[1]) === dominant ? up[1] >= 0 ? 'py' : 'ny' : up[0] >= 0 ? 'px' : 'nx';
  const uv = face === 'pz' ? [up[0] / dominant, up[1] / dominant] : face === 'nz' ? [-up[0] / dominant, up[1] / dominant]
    : face === 'py' ? [up[0] / dominant, -up[2] / dominant] : face === 'ny' ? [up[0] / dominant, up[2] / dominant]
      : face === 'px' ? [-up[2] / dominant, up[1] / dominant] : [up[2] / dominant, up[1] / dominant];
  const level = 16, cell = { face, level, x: Math.floor((uv[0] + 1) * .5 * 2 ** level), y: Math.floor((uv[1] + 1) * .5 * 2 ** level) };
  const cover = createPlanetSectorCover({ packet, radius, generation: sha(relief), refine: [cell] });
  const bank = packPlanetSectorCoverView(cover, { camera: { x: 0, y: 0, z: 0 } });
  const code = selectStageModuleSource(source + createPlanetSectorCoverWGSL() + `
@group(3) @binding(2) var<storage,read> cubeCoverData:array<vec4u>;
@compute @workgroup_size(32)
fn sectorFieldMain(@builtin(global_invocation_id) id:vec3u) {
 if(id.x>=${count}u){return;}
 var pos:vec3f;
 if(id.x<${receipt.actualSurfacePositions}u){
  let leaf=singlePointNumericLeaves[id.x].leaf;pos=leaf.ro+leaf.rd*leaf.hit.t;
 }else if(id.x<${receipt.actualSurfacePositions + 35}u){
  let n=id.x-${receipt.actualSurfacePositions}u;
  let latitudes=array<f32,7>(-90.0,-89.99,-45.0,0.0,45.0,89.99,90.0);
  let longitudes=array<f32,5>(-180.0,-179.999,0.0,179.999,180.0);
  let lat=radians(latitudes[(n/5u)%7u]);let lon=radians(longitudes[n%5u]);
  let direction=vec3f(cos(lat)*sin(lon),sin(lat),cos(lat)*cos(lon));
  pos=uBodyCenter()+direction*(uGravityBodyRadius()+100.0);
 }else{
  let n=id.x-${receipt.actualSurfacePositions + 35}u;let frame=globalReliefPointFrame();
  let last=vec2f(frame.east.w,frame.north.w)-vec2f(1.0);let blend=frame.up.w;
  let coords=array<f32,11>(-1.0,0.0,0.25,blend*0.5,blend+1.0,last.x*0.5,last.x-blend-1.0,last.x-blend*0.5,last.x-0.25,last.x,last.x+1.0);
  let coordinate=vec2f(coords[n%11u],select(last.y*0.5,blend*0.5,n>=11u));
  let delta=(coordinate-frame.grid.xy)/frame.grid.zw;
  let latitude=atan2(frame.projection.x,frame.projection.y)+delta.y;
  let e=cos(latitude)*sin(delta.x);
  let north=frame.projection.y*sin(latitude)-frame.projection.x*cos(latitude)*cos(delta.x);
  let radial=frame.projection.x*sin(latitude)+frame.projection.y*cos(latitude)*cos(delta.x);
  pos=frame.anchor.xyz+(frame.east.xyz*e+frame.north.xyz*north+frame.up.xyz*(radial-1.0))*frame.anchor.w;
 }
 // Synthetic coordinates begin at the reference ellipsoid, not the surface.
 // Project ONLY those seed points onto the unchanged field before the normal
 // offset; otherwise a downward ray begins hundreds of metres underground.
 if(id.x>=${receipt.actualSurfacePositions}u){
  for(var iteration=0u;iteration<3u;iteration++){
   pos-=globalReliefDirection(pos)*globalReliefField(pos);
  }
 }
 let normal=globalReliefNormal(pos);let ro=pos+normal*20.0;let rd=-normal;
 let root=intersectGlobalReliefDistance(ro,rd,0.01,1.0e12);
 let bodyRo=normalize(uCamPos()-uBodyCenter())*(uGravityBodyRadius()+uCameraHeight())+ro-uCamPos();
 var cursor=0u;var matched=0u;var candidates=0u;var unknown=0u;var visits=0u;
 ${omitQuery ? 'visits=cubeCoverData[0].y;' : `loop {
  let candidate=cubeCoverNextCandidate(0u,cursor,bodyRo,rd,0.01,1.0e12);
  visits+=candidate.visitedNodes;
  if(candidate.status==CUBE_SECTOR_MISS){break;}
  if(candidate.status==CUBE_SECTOR_UNKNOWN){unknown=1u;break;}
  candidates++;
  if(root>=candidate.enter&&root<=candidate.exit){matched++;}
  cursor=candidate.nextNode;
 }`}
 let rootPos=ro+rd*max(root,0.0);let field=globalReliefField(rootPos);
 let height=globalReliefRadialAltitude(rootPos)-field;let point=globalReliefPointSample(rootPos);
 singlePointNumericResults[id.x]=SinglePointNumericResult(vec4f(root,field,height,point.y),
  vec4f(f32(matched),f32(candidates),f32(unknown),f32(visits)),vec4f(normal,point.x),vec4u(id.x,0u,0u,${MARKER}u));
}
`, 'sectorFieldMain');
  const fixture = { schema: 1, entryPoint: 'sectorFieldMain', code,
    buffers: [{ id: 'uniforms', path: 'uniforms.bin', kind: 'uniform' }, { id: 'relief', path: 'relief.bin', kind: 'storage' },
      { id: 'leaves', path: 'leaves.bin', kind: 'storage' }, { id: 'bank', path: 'bank.bin', kind: 'storage' },
      { id: 'result', size: count * 64, kind: 'storage' }],
    groups: [[{ binding: 0, buffer: 'uniforms' }, { binding: 18, buffer: 'relief' }], [], [],
      [{ binding: 0, buffer: 'leaves' }, { binding: 1, buffer: 'result' }, { binding: 2, buffer: 'bank' }]],
    dispatch: [Math.ceil(count / 32), 1, 1], output: 'result', outputBytes: count * 64,
    completion: { strideWords: 16, offsetWords: 15, value: MARKER } };
  const reference = { count, capturedRows: receipt.actualSurfacePositions, geographicRows: 35, pointBoundaryRows: 22,
    sourceVersion: packet[0], radius, nodes: cover.nodes.length, sectors: cover.sectors.length, replacedCurrentFunctions: replaced,
    originalInputSHA256: Object.fromEntries(Object.entries(inputs).map(([name, bytes]) => [name, sha(bytes)])),
    shaderSHA256: sha(code), currentCanonicalSourceSHA256: sha(current),
    omitted: omitQuery, bodyFixedBank: true, gpuAdmitted: false };
  const files = { 'relief.bin': relief, 'uniforms.bin': inputs['uniforms.bin'], 'leaves.bin': inputs['leaves.bin'],
    'bank.bin': Buffer.from(bank.bytes), 'fixture.json': Buffer.from(JSON.stringify(fixture)),
    'reference.json': Buffer.from(JSON.stringify(reference, null, 2)) };
  return { files, reference };
}

export function verifyPlanetSectorFieldReport(report, reference) {
  if (report.status !== 'PASS' || report.errors?.length !== 0 || report.completionRecords !== reference.count
    || report.words?.length !== reference.count * 16 || report.words.some(value => !Number.isInteger(value) || value < 0 || value > 0xffffffff)) throw Error('Field GPU report shape');
  const bits = new DataView(new ArrayBuffer(4)), f = value => { bits.setUint32(0, value, true); return bits.getFloat32(0, true); };
  let roots = 0, blend = 0, interior = 0, outside = 0, minimumHeight = Infinity, maximumHeight = -Infinity;
  let residualFailures = 0, maximumResidualMeters = 0;
  const firstResidualFailures = [];
  for (let i = 0; i < reference.count; i++) {
    const row = report.words.slice(i * 16, i * 16 + 16), values = row.slice(0, 12).map(f);
    if (row[12] !== i || row[15] !== MARKER || values.some(value => !Number.isFinite(value))) throw Error('Field GPU completion/numerics');
    const [root, field, height, weight, matched, candidates, unknown, visited] = values;
    if (root < 0) throw Error(`Canonical field has no root at row ${i}`);
    if (matched < 1 || candidates < 1 || candidates > reference.sectors || unknown !== 0
      || visited < 1 || visited > reference.nodes) throw Error(`Curved hierarchy excluded canonical field root at row ${i}`);
    maximumResidualMeters = Math.max(maximumResidualMeters, Math.abs(field));
    if (Math.abs(field) > Math.max(.15, root * 3e-6)) {
      residualFailures++;
      if (firstResidualFailures.length < 8) firstResidualFailures.push({ row: i, root, field,
        kind: i < reference.capturedRows ? 'captured' : i < reference.capturedRows + reference.geographicRows ? 'geographic' : 'point-boundary' });
    }
    if (weight < 0 || weight > 1) throw Error('Point weight outside convex range');
    if (weight > 0 && weight < 1) blend++; else if (weight === 1) interior++; else outside++;
    minimumHeight = Math.min(minimumHeight, height); maximumHeight = Math.max(maximumHeight, height); roots++;
  }
  if (!blend || !interior || !outside) throw Error('Missing point blend/interior/outside coverage');
  return { status: residualFailures ? 'FAIL' : 'PASS', candidateContainment: 'PASS',
    canonicalResidual: residualFailures ? 'FAIL' : 'PASS', residualFailures, maximumResidualMeters, firstResidualFailures,
    roots, pointBlendRows: blend, pointInteriorRows: interior, pointOutsideRows: outside,
    minimumHeight, maximumHeight, scope: 'Fresh CURRENT canonical field roots retained by body-fixed curved candidate bank. Residual gate is separate and is NOT waived. Not camera-relative RHI admission, all fields, full scene/HDR, startup or FPS.' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [mode, input, output, argument, ...extra] = process.argv.slice(2), omitted = mode?.endsWith('-omitted');
  if (!input || !output || extra.length || !['generate', 'generate-omitted', 'run', 'run-omitted', 'verify', 'verify-omitted'].includes(mode)) throw Error('Expected mode input-fixture output-directory [executor/report]');
  const data = await createPlanetSectorFieldFixture(resolve(input), { omitQuery: omitted }), dir = resolve(output);
  if (mode.startsWith('generate')) {
    await mkdir(dir, { recursive: true }); for (const [name, bytes] of Object.entries(data.files)) await writeFile(join(dir, name), bytes);
    console.log(JSON.stringify(data.reference));
  } else if (mode.startsWith('run')) console.log(await executeGpuBufferFixture(dir, argument, data.files));
  else {
    const result = verifyPlanetSectorFieldReport(await readExecutedGpuBufferFixture(dir, argument, data.files), data.reference);
    console.log(JSON.stringify(result)); if (result.status !== 'PASS') process.exitCode = 1;
  }
}
