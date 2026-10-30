import { readFile, mkdir, writeFile, copyFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { createResumableGlobalReliefSource } from './candidates/resumable-global-relief.mjs';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';
import { createPointRelief, composePointReliefCamera } from '../engine/terrain/point-relief.mjs';
import { encodeGlobalRelief, decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';

const R = 6371000, RAD = Math.PI / 180;
const position = (lat, lon, radius) => [radius * Math.cos(lat * RAD) * Math.sin(lon * RAD),
  radius * Math.sin(lat * RAD), radius * Math.cos(lat * RAD) * Math.cos(lon * RAD)];

function synthetic(shape, lon = 37.5) {
  const size = 33, data = new Uint8Array(size * size * 4), view = new DataView(data.buffer);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++)
    view.setFloat32(4 * (y * size + x), shape === 'flat' ? 100
      : 100 + 40 * Math.exp(-(((x - 16) / 2) ** 2)) + 7 * Math.sin(y * .7), true);
  return createPointHeightField(data, { width: size, height: size,
    origin: [lon - .025, 55.825], step: [.05 / 32, -.05 / 32],
    grid: 'PixelIsPoint', dataType: 'float32-le', horizontalCrs: 4326, verticalCrs: 3855, units: 'metres' }, { blendCells: 4 });
}

export async function buildResumableReliefFixture({ realAssetRoot, queued = false, cursorReference = false, timing = false, scalarCost = false } = {}) {
  if (cursorReference && !queued) throw Error('Cursor reference requires queued comparison');
  if (timing && (!queued || !cursorReference)) throw Error('First timing gate requires queue vs cursor');
  if (scalarCost && !timing) throw Error('Scalar cost baseline requires explicit timing');
  const { ray, builder } = await loadRayTransport('specular');
  const scalar = ray.createGlobalReliefWGSL();
  let resumed = createResumableGlobalReliefSource(scalar, builder.functionRange);
  resumed = resumed.replace('  state.iteration += 1u;', '  state.iteration += 1u;\n  advanceCount++;');
  const instrument = source => source.replace(
    'fn globalReliefTraceSample(pos: vec3f, rd: vec3f, tangentSpeed: f32) -> vec4f {',
    'fn globalReliefTraceSample(pos: vec3f, rd: vec3f, tangentSpeed: f32) -> vec4f {\n  queryCount++;');
  const eye = position(55.8, 37.5, R + 5000);
  const shell = builder.functionRange(ray.createRayIntersectionsWGSL(), 'intersectGravityBodyShellRange').text;
  const common = `fn uGravityBodyRadius()->f32{return 6371000.;}
fn uCameraHeight()->f32{return 5000.;} fn uCamPos()->vec3f{return vec3f(0.);}
fn uBodyCenter()->vec3f{return vec3f(${eye.map(v => -Math.fround(v)).join(',')});}
${shell}
var<private> queryCount:u32=0u;
var<private> advanceCount:u32=0u;
`;
  const entry = body => `struct RayCase {origin:vec4f,direction:vec4f}
@group(0) @binding(0) var<storage,read> cases:array<RayCase>;
@group(0) @binding(1) var<storage,read_write> results:array<vec4f>;
@compute @workgroup_size(32) fn checkMain(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=arrayLength(&cases)){return;}
 let ro=cases[id.x].origin.xyz; let rd=cases[id.x].direction.xyz;
 ${body}
 results[id.x]=vec4f(t,f32(queryCount),f32(advanceCount),1234.);
}`;
  const baseline = entry('let t=intersectGlobalReliefDistance(ro,rd,.01,40000.);');
  const cursorEntry = entry(`let quantum=u32(cases[id.x].origin.w);
 var state=beginGlobalReliefTrace(ro,rd,.01,40000.);
 loop {
   if(state.status!=0u){break;}
   for(var i=0u;i<max(quantum,1u);i++){
     if(state.status!=0u){break;}
     state=advanceGlobalReliefTrace(state,ro,rd);
   }
   if(quantum==0u){break;} // Deliberately incomplete fixture control, not production policy.
 }
 let t=state.result;`);
  const candidate = queued ? baseline.slice(0, baseline.indexOf('@compute'))
    + (await import('./candidates/queued-relief-check-entry.mjs')).createQueuedReliefCheckEntry() : cursorEntry;
  const parent = decodeGlobalRelief(encodeGlobalRelief(4, 2, new Float32Array(8).fill(100)));
  const flat = synthetic('flat'), ridge = synthetic('ridge'), overlap = synthetic('ridge', 37.52), distant = synthetic('ridge', 37.65);
  const point = field => createPointRelief(parent, field, { radius: R });
  const fields = [flat, ridge, overlap, distant];
  const entries = [['global-parent-v1', parent], ['flat-v3', point(flat)], ['ridge-v3', point(ridge)],
    ['overlap-v4', composePointReliefCamera(point(ridge), point(overlap), { radius: R, moatCells: 4 })],
    ['separate-v4', composePointReliefCamera(point(ridge), point(distant), { radius: R, moatCells: 4 })]];
  let realSource = null;
  if (realAssetRoot) {
    const metadata = JSON.parse(await readFile(join(realAssetRoot, '1232-644-513.json'), 'utf8'));
    const bytes = await readFile(join(realAssetRoot, '1232-644-513.bin'));
    if (bytes.length !== metadata.bytes || metadata.sha256 !== '7f8ce7073bbef2facb072c381578fd5c918261026263d629e4d5c4d33116447a'
      || createHash('sha256').update(bytes).digest('hex') !== metadata.sha256) throw Error('Real DSM integrity');
    const field = createPointHeightField(bytes, metadata, { blendCells: 32 });
    fields.push(field); entries.push(['real-dsm-v3-synthetic-parent', point(field)]);
    realSource = { key: metadata.key, sha256: metadata.sha256, width: field.width, height: field.height };
  }
  const cases = [], labels = [];
  for (const [fieldIndex, field] of fields.entries()) for (const [x, y] of [[0, 0], [-.44, 0], [.44, 0], [0, -.49], [0, .49], [.6, 0]]) {
    const lat = field.center[1] + y * (field.height - 1) * Math.abs(field.step[1]);
    const lon = field.center[0] + x * (field.width - 1) * field.step[0];
    const altitude = field.sample(lat, lon)?.height ?? 100;
    const up = position(lat, lon, 1), east = [Math.cos(lon * RAD), 0, -Math.sin(lon * RAD)];
    for (const h of [-3, .2, 100]) for (const [e, u] of [[0, 1], [0, -1], [1, .01], [-1, .01]]) {
      const p = position(lat, lon, R + altitude + h), d = up.map((v, i) => v * u + east[i] * e), len = Math.hypot(...d);
      for (const quantum of [1, 7, 32, 128]) {
        cases.push([...p.map((v, i) => v - eye[i]), quantum, ...d.map(v => v / len), 0]);
        labels.push({ fieldIndex, x, y, height: h, direction: [e, u], quantum });
      }
    }
  }
  return { schema: 1, ...(timing ? { timing: true } : {}),
    ...(scalarCost ? { originalScalarSource: common + instrument(scalar) + baseline } : {}),
    dispatchDivisors: [32, queued ? 256 : 32],
    sources: [common + (cursorReference ? instrument(resumed) + cursorEntry.replace('f32(advanceCount),1234.', '0.0,1234.')
      : instrument(scalar) + baseline), common + instrument(resumed) + candidate],
    cases, labels, scenarios: entries.map(([shape, relief]) => ({ shape, packet: Array.from(relief.gpuPacket(R,
      { bodyCenter: [0, 0, 0], renderOrigin: eye })), source: shape.startsWith('real-') ? realSource : null })),
    scope: `Actual shared ${cursorReference ? 'resumable' : 'scalar'} vs ${queued ? 'workgroup-queued' : 'resumable'} relief GPU roots/query counts; v1/v3/v4 synthetic parent, optional verified real DSM; not game/FPS/native acceptance` };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2), at = args.indexOf('--real-root'), stage = args.indexOf('--stage');
  const fixture = await buildResumableReliefFixture({ scalarCost: args.includes('--scalar-cost'), timing: args.includes('--timing'), queued: args.includes('--queued'), cursorReference: args.includes('--cursor-reference'),
    realAssetRoot: at < 0 ? undefined : resolve(args[at + 1]) });
  if (stage < 0) process.stdout.write(JSON.stringify(fixture));
  else {
    const dist = resolve(args[stage + 1]);
    const info = JSON.parse(await readFile(join(dist, 'build-info.json'), 'utf8'));
    if (info.dirty !== false || !/^[a-f0-9]{40}$/.test(info.revision)) throw Error('Clean served artifact required');
    await mkdir(join(dist, 'tests'), { recursive: true });
    await writeFile(join(dist, 'tests/resumable-relief-fixture.json'), JSON.stringify(fixture));
    await copyFile(new URL('../tests/resumable-relief-gpu.html', import.meta.url), join(dist, 'tests/resumable-relief-gpu.html'));
    await copyFile(new URL('./candidates/time-relief-query-pair.mjs', import.meta.url), join(dist, 'tests/time-relief-query-pair.mjs'));
    console.log(JSON.stringify({ staged: true, baseRevision: info.revision, cases: fixture.cases.length,
      scenarios: fixture.scenarios.map(s => ({ shape: s.shape, floats: s.packet.length, source: s.source })) }));
  }
}
