import { mkdir, writeFile, copyFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { loadReliefLodSource } from './relief-lod-fixture.mjs';
import { createReliefLodAsset, decodeReliefLodAsset } from '../engine/terrain/relief-lod-asset.mjs';
import { createFineReliefRenderLod } from '../engine/terrain/fine-relief-render-lod.mjs';
import { createFineReliefLodTracePacket } from '../engine/terrain/fine-relief-lod-trace-packet.mjs';
import { createFineReliefLodRenderWGSL } from '../shaders/webgpu/fine-relief-lod-render.mjs';

const out = process.argv[2];
if (!out || !path.isAbsolute(out)) throw Error('NEW absolute QA directory required');
await mkdir(out);
const write = (name, value) => writeFile(path.join(out, name), value, { flag: 'wx' });
const loaded = await loadReliefLodSource(), R = loaded.radius, width = 480, height = 270;
const canonical = loaded.field.gpuPacket(R);
await write('canonical.bin', new Uint8Array(canonical.buffer));
const levels = []; let canonicalL0Bound;
for (const levelIndex of [0, 1]) {
  const encoded = await createReliefLodAsset(loaded.source, { levelIndex });
  const asset = await decodeReliefLodAsset(encoded.bytes, encoded), render = await createFineReliefRenderLod(loaded.field, asset);
  const packet = createFineReliefLodTracePacket(render), words = packet.words, config = packet.config;
  if (levelIndex === 0) canonicalL0Bound = config[4];
  await write(`level-${levelIndex}.bin`, new Uint8Array(words.buffer));
  await write(`config-${levelIndex}.bin`, new Uint8Array(config.buffer));
  levels.push({ levelIndex, artifactSha256: packet.artifactSha256, canonicalErrorM: render.maximumCanonicalErrorM });
}
const tightened = canonical.slice(); tightened[6] = Math.fround(canonicalL0Bound * 1.0002);
if (!(tightened[6] >= 1 && tightened[6] < canonical[6])) throw Error('This scoped fixture requires a tighter same-L0 source bound');
await write('canonical-tightened-bound.bin', new Uint8Array(tightened.buffer));
const vectors = (lat, lon) => {
  const a = lat * Math.PI / 180, b = lon * Math.PI / 180;
  return { up: [Math.cos(a) * Math.sin(b), Math.sin(a), Math.cos(a) * Math.cos(b)],
    east: [Math.cos(b), 0, -Math.sin(b)], north: [-Math.sin(a) * Math.sin(b), Math.cos(a), -Math.sin(a) * Math.cos(b)] };
};
const frames = [];
for (let step = 0; step < 5; step++) frames.push({ name: `front-${step}`, latitude: 46.5 + step * .025,
  longitude: 9.5 + step * .025, altitude: 1900000 + step * 50000, chosenLevel: step < 2 ? 0 : 1 });
frames.push({ name: 'limb-control', latitude: 0, longitude: -40, altitude: 10000000, chosenLevel: 0 });
frames.push({ name: 'limb', latitude: 0, longitude: -40, altitude: 10000000, chosenLevel: 1 });
for (const frame of frames) {
  const { up, east, north } = vectors(frame.latitude, frame.longitude), world = new Float32Array(28);
  world.set([...up.map(n => -n * (R + frame.altitude)), R], 0);
  world.set([0, 0, 0, frame.altitude], 4);
  world.set([...up.map(n => -n), Math.tan(35 * Math.PI / 180)], 8);
  world.set([...east.map(n => -n), width / height], 12);
  world.set([...north, height / Math.tan(35 * Math.PI / 180)], 16);
  world.set([width, height, 0, 0], 20);
  const sun = up.map((n, i) => n * .23 + east[i] * .65 + north[i] * .3), length = Math.hypot(...sun);
  world.set([...sun.map(n => n / length), 4], 24);
  await write(`${frame.name}.bin`, new Uint8Array(world.buffer));
}
const chunks = globalThis.EngineShaderChunks.webgpuRay;
const intersections = chunks.createRayIntersectionsWGSL();
const shell = intersections.slice(intersections.indexOf('fn intersectGravityBodyShellRange('), intersections.indexOf('// Multipatch atlas'));
const common = `struct World{center:vec4f,camera:vec4f,forward:vec4f,right:vec4f,up:vec4f,size:vec4f,sun:vec4f,}
@group(0) @binding(0) var<uniform> world:World;
@group(0) @binding(1) var<storage,read_write> output:array<vec4f>;
fn uCamPos()->vec3f{return world.camera.xyz;}fn uBodyCenter()->vec3f{return world.center.xyz;}
fn uGravityBodyRadius()->f32{return world.center.w;}fn uCameraHeight()->f32{return world.camera.w;}
fn pixelRay(index:u32)->vec3f{
 let width=u32(world.size.x);let xy=vec2f(f32(index%width),f32(index/width));
 var uv=(xy+vec2f(0.5))/world.size.xy-vec2f(0.5);uv.y=-uv.y;
 return normalize(world.forward.xyz+world.right.xyz*(uv.x*world.forward.w*world.right.w)+world.up.xyz*(uv.y*world.forward.w));
}
fn storePixel(index:u32,hit:vec3f,normal:vec3f,roi:f32){
 var color=vec3f(0.003,0.006,0.012);
 if(hit.y==1.0){color=vec3f(0.16,0.23,0.12)*(0.03+world.sun.w*max(0.0,dot(normal,world.sun.xyz)));}
 output[index*3u]=vec4f(color,1.0);output[index*3u+1u]=vec4f(normal,roi);
 output[index*3u+2u]=vec4f(hit,1.0);
}
`;
const globalSource = shell + chunks.createGlobalReliefWGSL();
const canonicalPacketSha256 = createHash('sha256').update(new Uint8Array(canonical.buffer)).digest('hex');
if (canonicalPacketSha256 !== '7360b98eec7e427f386068ecc49e114c4cfc7cccb6a37557fa5f8e742c7bc3c9') throw Error('Refresh source-owned limb CPU witnesses after packet changes');
const witnesses = [[137 + 8 * width, 14884078, 14884349.896549499, 0], [350 + 15 * width, 14825080, 14825424.31240933, 0],
  [359 + 24 * width, 14824238, 14824619.832235463, 0], [117 + 28 * width, 14644066, 14644275.52432132, 0]];
await write('limb-witnesses.bin', new Uint8Array(new Float32Array(witnesses.flat()).buffer));
let witnessSource = globalSource;
const sampleAnchor = 'fn globalReliefTraceSample(pos: vec3f, rd: vec3f, tangentSpeed: f32) -> vec4f {';
const endAnchor = '  return miss;\n}\n\nfn intersectGlobalRelief(ro:';
if (witnessSource.split(sampleAnchor).length !== 2 || witnessSource.split(endAnchor).length !== 2) throw Error('Canonical trace witness instrumentation anchor');
witnessSource = witnessSource.replace(sampleAnchor, `${sampleAnchor}\n witnessCalls+=1.0;`)
  .replace(endAnchor, '  witnessExhausted=1.0;\n  return miss;\n}\n\nfn intersectGlobalRelief(ro:');
const canonicalRoi = `fn roiAt(pos:vec3f)->f32{let ll=globalReliefLatLon(globalReliefDirection(pos));return select(0.0,1.0,globalReliefFineWeight(globalReliefFineCoordinate(ll.x,ll.y))>0.0);}`;
const programs = {
  canonicalImage: common + globalSource + canonicalRoi + `
@compute @workgroup_size(64) fn canonicalImage(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=u32(world.size.x*world.size.y)){return;}let rd=pixelRay(id.x);
 let t=intersectGlobalReliefDistance(uCamPos(),rd,0.01,1e9);var normal=vec3f(0.0);var roi=0.0;
 if(t>=0.0){let pos=uCamPos()+rd*t;normal=globalReliefNormal(pos);roi=roiAt(pos);}
 storePixel(id.x,vec3f(t,select(2.0,1.0,t>=0.0),0.0),normal,roi);
}`,
  selectedImage: common + '@group(0) @binding(2) var<uniform> config:array<vec4f,4>;\n@group(0) @binding(19) var<storage,read> lodHeights:array<f32>;\n' + createFineReliefLodRenderWGSL() + `
@compute @workgroup_size(64) fn selectedImage(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=u32(world.size.x*world.size.y)){return;}let rd=pixelRay(id.x);var hit=fineTraceTrace(uCamPos(),rd,0.01,1e9,config);
 var normal=vec3f(0.0);var roi=0.0;
 if(hit.y==1.0){let pos=uCamPos()+rd*hit.x;let n=fineTraceNormal(pos,config);
  if(n.w<0.5){hit=vec4f(-1.0,0.0,0.0,0.0);}else{normal=n.xyz;}
  let ll=fineTraceLatLon(fineTraceDirection(pos));var x=ll.y+180.0-lodHeights[11]*5.0;x-=360.0*floor(x/360.0);
  let c=vec2f(x,90.0-lodHeights[12]*5.0-ll.x);roi=select(0.0,1.0,all(c>vec2f(0.0))&&all(c<vec2f(10.0)));
 }
 storePixel(id.x,vec3f(hit.x,hit.y,select(0.0,1.0,hit.y==0.0||hit.y==3.0)),normal,roi);
}`,
  canonicalNormalImage: common + globalSource + canonicalRoi + `
@group(0) @binding(4) var<storage,read> selectedHits:array<vec4f>;
@compute @workgroup_size(64) fn canonicalNormalImage(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=u32(world.size.x*world.size.y)){return;}let hit=selectedHits[id.x*3u+2u];let rd=pixelRay(id.x);var normal=vec3f(0.0);var roi=0.0;
 if(hit.y==1.0){let pos=uCamPos()+rd*hit.x;normal=globalReliefNormal(pos);roi=roiAt(pos);}
 storePixel(id.x,hit.xyz,normal,roi);
}`,
  limbWitnessImage: common + 'var<private> witnessCalls:f32;\nvar<private> witnessExhausted:f32;\n' + witnessSource + `
@group(0) @binding(5) var<storage,read> witnesses:array<vec4f>;
@compute @workgroup_size(64) fn limbWitnessImage(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=arrayLength(&witnesses)){return;}let row=witnesses[id.x];let rd=pixelRay(u32(row.x));witnessCalls=0.0;witnessExhausted=0.0;
 let t=intersectGlobalReliefDistance(uCamPos(),rd,0.01,1e9);
 output[id.x*3u]=vec4f(t,witnessCalls,witnessExhausted,1.0);
 output[id.x*3u+1u]=vec4f(globalReliefField(uCamPos()+rd*row.y),globalReliefField(uCamPos()+rd*row.z),globalReliefField(uCamPos()+rd*(row.z+5000.0)),1.0);
 output[id.x*3u+2u]=vec4f(rd,1.0);
}`,
};
const shaders = {};
for (const [name, code] of Object.entries(programs)) { await write(`${name}.wgsl`, code); shaders[name] = createHash('sha256').update(code).digest('hex'); }
await write('fixture.json', JSON.stringify({ scope: 'direct diffuse normal/geometry diagnostic, not full production HDR or FPS',
  width, height, radius: R, source: loaded.provenance, levels, frames,
  shaders, canonicalPacketSha256, witnesses,
  headerOnlyExperiment: { oldL: canonical[6], tightenedL: tightened[6], sameL0HeightBytes: true, maxSteps: 192 },
  fallbackPolicy: 'QA composites unsupported selected pixels from the already validated canonical image; not a production fallback implementation',
  gates: { roiLinearRgbRmse: .015, roiP95NormalDegrees: 5, roiMaximumRgbDifference: .15, hitMaskDifferences: 0, minimumRoiSelectedCoverage: .90 } }));
await copyFile(new URL('../tests/fine-relief-lod-image-gpu.html', import.meta.url), path.join(out, 'index.html'));
await copyFile(new URL('../tests/helpers/relief-lod-image-metrics.mjs', import.meta.url), path.join(out, 'metrics.mjs'));
console.log(JSON.stringify({ out, frames: frames.length, width, height }));
