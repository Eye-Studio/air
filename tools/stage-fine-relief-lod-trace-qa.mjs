import { mkdir, writeFile, copyFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { loadReliefLodSource } from './relief-lod-fixture.mjs';
import { createReliefLodAsset, decodeReliefLodAsset } from '../engine/terrain/relief-lod-asset.mjs';
import { createFineReliefRenderLod, fineReliefLodTraceBounds } from '../engine/terrain/fine-relief-render-lod.mjs';
import { createFineReliefLodTracePacket } from '../engine/terrain/fine-relief-lod-trace-packet.mjs';
import { createFineReliefLodTraceWGSL } from '../shaders/webgpu/fine-relief-lod-trace.mjs';

const out = process.argv[2];
if (!out || !path.isAbsolute(out)) throw Error('Absolute NEW QA directory required');
await mkdir(out);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const write = (name, data) => writeFile(path.join(out, name), data, { flag: 'wx' });
const loaded = await loadReliefLodSource(), R = loaded.radius, H = 2000000, grid = 33;
const lat = 46.5 * Math.PI / 180, lon = 9.5 * Math.PI / 180;
const authoredUp = [Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon)];
const center = authoredUp.map(n => Math.fround(-n * (R + H)));
const norm = v => { const l = Math.hypot(...v); return v.map(n => n / l); };
const dot = (a, b) => a.reduce((s, n, i) => s + n * b[i], 0);
const up = norm(center.map(n => -n)), east = [Math.cos(lon), 0, -Math.sin(lon)];
const north = [-Math.sin(lat) * Math.sin(lon), Math.cos(lat), -Math.sin(lat) * Math.cos(lon)];
const rays = [];
for (let y = 0; y < grid; y++) for (let x = 0; x < grid; x++) {
  const a = ((x + .5) / grid - .5) * Math.tan(35 * Math.PI / 180) * 4 / 3;
  const b = ((y + .5) / grid - .5) * Math.tan(35 * Math.PI / 180);
  const speed = [.5, 1, 2][(x + y) % 3];
  rays.push(norm(up.map((n, i) => -n + east[i] * a + north[i] * b)).map(n => Math.fround(n * speed)));
}
const repetitions = 16, repeat = values => Array.from({ length: repetitions }, () => values).flat();
const input = new Float32Array(repeat(rays).flatMap(rd => [0, 0, 0, .01, ...rd, 1e9]));
await write('rays.bin', new Uint8Array(input.buffer));
function shell(rd, radius) {
  const h = H + R - radius, a = dot(rd, rd), b = (R + H) * dot(up, rd), c = h * (2 * radius + h);
  const d = b * b - a * c;
  if (d < 0) return null;
  const q = -b - Math.sign(b) * Math.sqrt(d);
  return [Math.min(q / a, c / q), Math.max(q / a, c / q)];
}
function referenceRoot(field, bounds, rd) {
  const range = shell(rd, R + bounds.maximumHeightM);
  if (!range || range[1] < .01) return -1;
  let t = Math.max(.01, range[0]), end = range[1];
  for (let i = 0; i < 2048; i++) {
    const d = rd.map(n => n * t), v = dot(d, up), tangent = d.map((n, k) => n - up[k] * v);
    const h = H + v, tt = dot(tangent, tangent);
    const altitude = (h * (2 * R + h) + tt) / (Math.sqrt((R + h) ** 2 + tt) + R);
    const direction = norm(up.map((n, k) => n * (R + H) + d[k]));
    const height = field.sampleHeight(Math.asin(Math.max(-1, Math.min(1, direction[1]))) * 180 / Math.PI,
      Math.atan2(direction[0], direction[2]) * 180 / Math.PI);
    const f = altitude - height;
    if (Math.abs(f) < 1e-5) return t;
    if (f < 0) throw Error('Independent positive safe-step oracle crossed a root');
    const next = Math.min(end, t + f / bounds.fieldLipschitzUpperBound / Math.hypot(...rd) * .75);
    if (!(next > t) || t >= end) return -1;
    t = next;
  }
  throw Error('Independent CPU root budget exhausted');
}
const accessors = `fn uGravityBodyRadius()->f32{return ${R}.0;}\nfn uCameraHeight()->f32{return ${H}.0;}
fn uCamPos()->vec3f{return vec3f(0.0);}\nfn uBodyCenter()->vec3f{return vec3f(${center.map(n => `${n}`).join(',')});}\n`;
const chunks = globalThis.EngineShaderChunks.webgpuRay;
const intersections = chunks.createRayIntersectionsWGSL();
const shellSource = intersections.slice(intersections.indexOf('fn intersectGravityBodyShellRange('), intersections.indexOf('// Multipatch atlas'));
const canonical = loaded.field.gpuPacket(R);
const boundary = [], boundaryExpected = [];
const tangentAngle = Math.asin((R + canonical[5]) / (R + H));
for (const offset of [-.00002, 0, .00002]) for (const speed of [.5, 1, 2]) {
  const theta = tangentAngle + offset;
  const rd = up.map((n, i) => Math.fround((-n * Math.cos(theta) + east[i] * Math.sin(theta)) * speed));
  boundary.push(0, 0, 0, .01, ...rd, 1e9);
  boundaryExpected.push(0);
}
for (const speed of [.5, 1, 2]) for (const vector of [up, east]) {
  boundary.push(0, 0, 0, .01, ...vector.map(n => Math.fround(n * speed)), 1e9);
  boundaryExpected.push(2);
}
await write('boundary.bin', new Uint8Array(new Float32Array(boundary).buffer));
await write('canonical.bin', new Uint8Array(canonical.buffer));
const cases = `struct RayCase{origin:vec4f,direction:vec4f,}
@group(0) @binding(0) var<storage,read> cases:array<RayCase>;
@group(0) @binding(1) var<storage,read_write> results:array<vec4f>;\n`;
let baseline = chunks.createGlobalReliefWGSL();
const anchor = 'fn globalReliefTraceSample(pos: vec3f, rd: vec3f, tangentSpeed: f32) -> vec4f {';
if (baseline.split(anchor).length !== 2) throw Error('Canonical sample counter anchor');
baseline = baseline.replace(anchor, `${anchor}\n queryCount+=1.0;`);
const baseCode = accessors + 'var<private> queryCount:f32;\n' + shellSource + baseline + cases + `
@compute @workgroup_size(64) fn cs(@builtin(global_invocation_id) id:vec3u){
if(id.x>=arrayLength(&cases)){return;}queryCount=0.0;let r=cases[id.x];
let t=intersectGlobalReliefDistance(r.origin.xyz,r.direction.xyz,r.origin.w,r.direction.w);
results[id.x]=vec4f(t,select(2.0,1.0,t>=0.0),queryCount,1.0);}`;
await write('canonical.wgsl', baseCode);
const traceCode = accessors + '@group(0) @binding(18) var<storage,read> lodHeights:array<f32>;\n'
  + '@group(0) @binding(2) var<uniform> cfg:array<vec4f,4>;\n' + createFineReliefLodTraceWGSL() + cases + `
@compute @workgroup_size(64) fn cs(@builtin(global_invocation_id) id:vec3u){
if(id.x>=arrayLength(&cases)){return;}let r=cases[id.x];
let hit=fineTraceTrace(r.origin.xyz,r.direction.xyz,r.origin.w,r.direction.w,cfg);
results[id.x]=vec4f(hit.xyz,1.0);}`;
await write('selected.wgsl', traceCode);
const meta = { scope: 'selected-field GPU intersection component; not game image/FPS/default admission',
  radius: R, height: H, grid, uniqueRays: rays.length, rayCount: rays.length * repetitions, repetitions,
  viewportHeight: 720, focalPixels: 720 / Math.tan(35 * Math.PI / 180),
  boundaryCases: boundary.length / 8, boundaryExpected, source: loaded.provenance, canonicalPacketSha256: hash(new Uint8Array(canonical.buffer)),
  shaders: { canonical: hash(baseCode), selected: hash(traceCode) }, levels: [] };
for (const levelIndex of [0, 1, 5, 10]) {
  const cooked = await createReliefLodAsset(loaded.source, { levelIndex });
  const asset = await decodeReliefLodAsset(cooked.bytes, cooked), field = await createFineReliefRenderLod(loaded.field, asset);
  const packet = createFineReliefLodTracePacket(field), words = packet.words, config = packet.config;
  await write(`level-${levelIndex}.bin`, new Uint8Array(words.buffer));
  await write(`config-${levelIndex}.bin`, new Uint8Array(config.buffer));
  const bounds = fineReliefLodTraceBounds(field), expected = rays.map(rd => referenceRoot(field, bounds, rd));
  meta.levels.push({ levelIndex, canonicalErrorM: field.maximumCanonicalErrorM, config: Array.from(config),
    packetSha256: hash(new Uint8Array(words.buffer)), expected: repeat(expected),
    sourceGeneration: packet.sourceGeneration, artifactSha256: packet.artifactSha256 });
}
meta.canonicalExpected = repeat(rays.map(rd => referenceRoot(loaded.field,
  { maximumHeightM: canonical[5], fieldLipschitzUpperBound: canonical[6] }, rd)));
await write('fixture.json', JSON.stringify(meta));
await copyFile(new URL('../tests/fine-relief-lod-trace-gpu.html', import.meta.url), path.join(out, 'index.html'));
console.log(JSON.stringify({ out, rays: rays.length, levels: meta.levels.map(n => n.levelIndex), shaders: meta.shaders }));
