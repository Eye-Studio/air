import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { createFineRelief } from '../engine/terrain/fine-relief.mjs';
import { ETOPO60_PACK } from '../engine/terrain/etopo-source.mjs';

const out = process.argv[2];
if (!out || !path.isAbsolute(out)) throw Error('NEW absolute QA directory required');
await mkdir(out);
const root = new URL('../', import.meta.url), sha = bytes => createHash('sha256').update(bytes).digest('hex');
const read = name => readFile(new URL(name, root));
const write = (name, data) => writeFile(path.join(out, name), data, { flag: 'wx' });
const tileRoot = 'assets/world/terrain/global/tiles-60s/', manifestBytes = await read(`${tileRoot}manifest.json`);
if (manifestBytes.length !== ETOPO60_PACK.manifestBytes || sha(manifestBytes) !== ETOPO60_PACK.manifestSha256) throw Error('Pinned ETOPO manifest required');
const manifest = JSON.parse(manifestBytes), tiles = [], sources = [];
for (const [x, y] of [[37, 8], [38, 8], [37, 9], [38, 9]]) {
  const entry = manifest.tiles[`relief60/${x}/${y}`], file = `${x}/${y}.airtile`, bytes = await read(tileRoot + file);
  if (entry?.file !== file || bytes.length !== entry.bytes || bytes.length !== ETOPO60_PACK.tileBytes || sha(bytes) !== entry.sha256) throw Error('Pinned actual ETOPO tile required');
  tiles.push(bytes); sources.push({ file, sha256: entry.sha256 });
}
const R = 6371000, H = 10000000, y = 8, base = decodeGlobalRelief(await read('assets/world/terrain/global/relief-10min.airdem'));
const fine = createFineRelief(base, tiles, { x: 37, y, radius: R }), candidate = fine.gpuPacket(R), parent = base.gpuPacket(R);
const old = candidate.slice(), offset = candidate[9], size = candidate[10];
let minimum = Infinity, maximum = -Infinity, dx = 0, dy = 0;
for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
  const at = offset + j * size + i, v = candidate[at]; minimum = Math.min(minimum, v); maximum = Math.max(maximum, v);
  if (i) dx = Math.max(dx, Math.abs(v - candidate[at - 1]));
  if (j) dy = Math.max(dy, Math.abs(v - candidate[at - size]));
}
// Exact pre-fix metadata formula; every other word is independently hash-checked.
const rad = Math.PI / 180, cosine = Math.cos(Math.max(Math.abs(90 - y * 5), Math.abs(90 - (y + 2) * 5)) * rad);
const inner = R + old[4], fineSlope = Math.hypot(dx / cosine, dy) / (rad / 60 * inner);
const difference = Math.max(Math.abs(maximum - parent[4]), Math.abs(minimum - parent[5]));
const blend = 1.5 * Math.hypot(1 / cosine, 1) * difference / (.5 * rad * inner);
const slope = Math.max(fineSlope, Math.sqrt(Math.max(0, parent[6] ** 2 - 1))) + blend;
old[6] = Math.fround(Math.sqrt(1 + slope * slope) * 1.0002);
const oldHash = sha(new Uint8Array(old.buffer));
if (oldHash !== '7360b98eec7e427f386068ecc49e114c4cfc7cccb6a37557fa5f8e742c7bc3c9') throw Error('Legacy packet differs from captured actual GPU control');
const a = new Uint32Array(old.buffer), b = new Uint32Array(candidate.buffer);
for (let i = 0; i < a.length; i++) if (i !== 6 && a[i] !== b[i]) throw Error('Heights or non-bound metadata changed');
await write('before.bin', new Uint8Array(old.buffer)); await write('after.bin', new Uint8Array(candidate.buffer));
const context = { window: {} };
for (const file of ['shaders/webgpu/global-relief.js', 'shaders/webgpu/ray-intersections.js']) vm.runInNewContext(await read(file), context);
const chunks = context.window.EngineShaderChunks.webgpuRay, intersections = chunks.createRayIntersectionsWGSL();
const shell = intersections.slice(intersections.indexOf('fn intersectGravityBodyShellRange('), intersections.indexOf('// Multipatch atlas'));
let body = chunks.createGlobalReliefWGSL();
const sampleAnchor = 'fn globalReliefTraceSample(pos: vec3f, rd: vec3f, tangentSpeed: f32) -> vec4f {';
const endAnchor = '  return miss;\n}\n\nfn intersectGlobalRelief(ro:';
if (body.split(sampleAnchor).length !== 2 || body.split(endAnchor).length !== 2) throw Error('Actual canonical trace anchors');
body = body.replace(sampleAnchor, `${sampleAnchor}\n queryCount+=1.0;`).replace(endAnchor, '  exhausted=1.0;\n  return miss;\n}\n\nfn intersectGlobalRelief(ro:');
const lon = -40 * rad, up = [Math.sin(lon), 0, Math.cos(lon)], center = up.map(n => Math.fround(-n * (R + H)));
const witnesses = [
  [[.7797574996948242,.3022237718105316,-.5483055710792542],14884349.896549499],
  [[.3899507224559784,.28551459312438965,-.8754540681838989],14825424.31240933],
  [[.37347835302352905,.2640113830566406,-.8892760276794434],14824619.832235463],
  [[.8167340159416199,.25455763936042786,-.5178281664848328],14644275.52432132],
];
const cases = witnesses.map(([rd, ref]) => [0,0,0,.01,...rd,1e9,ref,0,0,0]);
const east = [Math.cos(lon), 0, -Math.sin(lon)], north = [0, 1, 0];
for (let y = 0; y < 17; y++) for (let x = 0; x < 17; x++) {
  const px = ((x + .5) / 17 - .5) * Math.tan(35 * rad) * 16 / 9, py = ((y + .5) / 17 - .5) * Math.tan(35 * rad);
  const v = up.map((n, i) => -n - east[i] * px + north[i] * py), length = Math.hypot(...v), rd = v.map(n => Math.fround(n / length));
  cases.push([0,0,0,.01,...rd,1e9,0,0,0,0]);
}
await write('rays.bin', new Uint8Array(new Float32Array(cases.flat()).buffer));
const code = `fn uCamPos()->vec3f{return vec3f(0.0);}fn uBodyCenter()->vec3f{return vec3f(${center.join(',')});}
fn uCameraHeight()->f32{return ${H}.0;}fn uGravityBodyRadius()->f32{return ${R}.0;}
var<private> queryCount:f32;var<private> exhausted:f32;
${shell}${body}
struct RayCase{origin:vec4f,direction:vec4f,reference:vec4f,}
@group(0) @binding(0) var<storage,read> cases:array<RayCase>;
@group(0) @binding(1) var<storage,read_write> output:array<vec4f>;
@compute @workgroup_size(64) fn cs(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=arrayLength(&cases)){return;}let r=cases[id.x];queryCount=0.0;exhausted=0.0;
 let t=intersectGlobalReliefDistance(r.origin.xyz,r.direction.xyz,r.origin.w,r.direction.w);
 var rootField=0.0;if(t>=0.0){rootField=globalReliefField(r.origin.xyz+r.direction.xyz*t);}
 output[id.x*2u]=vec4f(t,queryCount,exhausted,1.0);
 output[id.x*2u+1u]=vec4f(rootField,globalReliefField(r.origin.xyz+r.direction.xyz*r.reference.x),globalReliefField(r.origin.xyz+r.direction.xyz*(r.reference.x+5000.0)),1.0);
}`;
await write('trace.wgsl', code);
await write('fixture.json', JSON.stringify({ source: sources, manifestSha256: sha(manifestBytes), cases: cases.length,
  witnessCount: witnesses.length, beforeSha256: oldHash, afterSha256: sha(new Uint8Array(candidate.buffer)),
  beforeL: old[6], afterL: candidate[6], shaderSha256: sha(code), fieldHeightBytesUnchanged: true, maxSteps: 192 }));
await copyFile(new URL('../tests/fine-relief-local-bound-gpu.html', import.meta.url), path.join(out, 'index.html'));
console.log(JSON.stringify({ out, cases: cases.length, beforeL: old[6], afterL: candidate[6] }));
