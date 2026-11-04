import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { decodeGlobalRelief, encodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { createFineRelief } from '../engine/terrain/fine-relief.mjs';
import { encodeReliefTile, TILE_SIZE } from '../engine/terrain/relief-tile.mjs';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';
import { createPointRelief, composePointReliefCamera } from '../engine/terrain/point-relief.mjs';
import { packFineParentDomainRelief } from '../engine/terrain/fine-parent-representation.mjs';
import { specializeSinglePointReliefSource } from '../shaders/webgpu/single-point-relief-source.mjs';
import { specializePointPairReliefSource } from '../shaders/webgpu/point-pair-relief-source.mjs';
import { fuseSinglePointTraceSample } from '../shaders/webgpu/point-sample-fusion.mjs';
import { applyFineParentTraceBounds } from '../shaders/webgpu/fine-parent-trace-bounds.mjs';

const R = 6371000, RAD = Math.PI / 180;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const smooth = x => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };
const position = (lat, lon, radius) => [radius * Math.cos(lat * RAD) * Math.sin(lon * RAD),
  radius * Math.sin(lat * RAD), radius * Math.cos(lat * RAD) * Math.cos(lon * RAD)];
const bytes = values => {
  const out = Buffer.alloc(values.length * 4);
  values.forEach((v, i) => out.writeFloatLE(v, i * 4));
  return out;
};
function point(lon, height) {
  return createPointHeightField(new Uint8Array(bytes(new Array(81).fill(height))), {
    width: 9, height: 9, origin: [lon - .04, 45.04], step: [.01, -.01],
    grid: 'PixelIsPoint', dataType: 'float32-le', horizontalCrs: 4326, verticalCrs: 3855, units: 'metres',
  }, { blendCells: 2 });
}

const ENTRY = `
@group(0) @binding(0) var<storage,read> positions:array<vec4f>;
struct NestedResult { trace:vec4f, probes:vec4f, support:vec4f, complete:vec4f }
@group(0) @binding(1) var<storage,read_write> results:array<NestedResult>;
@compute @workgroup_size(32)
fn nestedPointMain(@builtin(global_invocation_id) id:vec3u) {
  if(id.x>=arrayLength(&positions)){return;}
  let pos=positions[id.x].xyz;
  let rd=-globalReliefDirection(pos);
  let d=u32(globalRelief[15]);
  let actor=globalReliefPointSampleAt(d,pos);
  var camera=vec2f(0.0); var cameraDistance=1e30; var mask=0.0;
  if(globalRelief[0]==4.0){
    let c=u32(globalRelief[d+37u]);
    camera=globalReliefPointSampleAt(c,pos);
    cameraDistance=globalReliefPointTraceDistance(c,pos);
    mask=globalReliefPointActorMask(pos);
  }
  results[id.x]=NestedResult(globalReliefTraceSample(pos,rd,0.0),
    vec4f(globalReliefField(pos),actor.y,camera.y,mask),
    vec4f(globalReliefPointTraceDistance(d,pos),cameraDistance,globalRelief[d+3u],globalRelief[6]),
    vec4f(select(0.0,1.0,globalReliefHeaderOk()),f32(id.x),837421.0,1.0));
}`;

/** CPU expectations use declared geographic rectangles and constant heights,
 * not the shader transform, trace helper, or producer's sampleHeight method. */
export function nestedExpectation(lat, lon, centers) {
  const fineWeight = lon > 5 && lon < 15 && lat > 40 && lat < 50
    ? smooth(Math.min(lon - 5, 15 - lon) / .5) * smooth(Math.min(lat - 40, 50 - lat) / .5) : 0;
  const parentHeight = 100 + 200 * fineWeight;
  const weights = centers.map(c => smooth((.04 - Math.abs(lon - c)) / .02)
    * smooth((.04 - Math.abs(lat - 45)) / .02));
  const outsideActor = Math.hypot(Math.max(Math.abs(lon - centers[0]) - .04, 0) / .01,
    Math.max(Math.abs(lat - 45) - .04, 0) / .01);
  const mask = centers.length === 2 ? smooth(outsideActor / 2) : 0;
  const height = parentHeight + (500 - parentHeight) * weights[0]
    + (centers.length === 2 ? (700 - parentHeight) * weights[1] * mask : 0);
  // A specific point ON each support is a conservative upper bound on entry
  // distance. It need not be the closest point of the spherical rectangle.
  const p = position(lat, lon, R + 800);
  const entry = (south, north, west, east) => {
    const q = position(Math.max(south, Math.min(north, lat)), Math.max(west, Math.min(east, lon)), R + 800);
    return Math.hypot(...p.map((v, i) => v - q[i]));
  };
  return { field: 800 - height, weights, mask, active: weights.some(w => w > 0),
    outsideFine: fineWeight === 0, fineEntry: entry(40, 50, 5, 15),
    pointEntry: Math.min(...centers.map(c => entry(44.96, 45.04, c - .04, c + .04))) };
}

export function checkNestedResults(fixture, scenario, canonical, extended) {
  const check = (ok, message) => { if (!ok) throw Error(`${scenario.name}: ${message}`); };
  check(canonical.length === scenario.count * 16 && extended.length === canonical.length, 'result extent');
  let active = 0, parent = 0, pointCaps = 0, fineCaps = 0;
  for (let i = 0; i < scenario.count; i++) {
    const row = scenario.rows[i], e = row.expected;
    const a = canonical.subarray(i * 16, i * 16 + 16), b = extended.subarray(i * 16, i * 16 + 16);
    for (const v of [a, b]) {
      check(Array.from(v).every(Number.isFinite), `NaN poison/incomplete row ${i}`);
      check(v[12] === 1 && v[13] === i && v[14] === fixture.completion && v[15] === 1, `completion/header ${i}`);
      check(Math.abs(v[4] - e.field) <= fixture.tolerances.field, `independent field ${i}`);
      check(Math.abs(v[0] - e.field) <= fixture.tolerances.field, `independent trace field ${i}`);
      check(Math.abs(v[5] - e.weights[0]) <= fixture.tolerances.weight, `actor ownership ${i}`);
      check(Math.abs(v[6] - (e.weights[1] || 0)) <= fixture.tolerances.weight, `camera ownership ${i}`);
      check(Math.abs(v[7] - e.mask) <= fixture.tolerances.weight, `actor moat ${i}`);
      check(v[1] > 0 && v[2] > 0 && [0, 1].includes(v[3]), `trace bounds ${i}`);
    }
    for (let j = 4; j < 16; j++) check(a[j] === b[j], `field/ownership/support changed ${i}:${j}`);
    if (e.active || row.kind.startsWith('fine-transition-guard')) {
      for (let j = 0; j < 4; j++) check(a[j] === b[j], `active/guard trace changed ${i}:${j}`);
      if (e.active) active++;
    }
    if (row.parentPath) {
      parent++;
      check(!e.active && e.outsideFine && Math.min(b[8], b[9]) > 1, `parent domain precondition ${i}`);
      check(Math.abs(b[1] - scenario.parentBound) < .000001 && b[1] < a[1], `parent bound witness ${i}`);
      check(b[2] > 1 && b[2] < 1e29 && b[3] === 0, `positive spatial parent path ${i}`);
      check(b[2] <= Math.min(b[8], b[9]) + .01, `point helper cap ${i}`);
      check(b[2] <= Math.min(e.fineEntry, e.pointEntry) + fixture.tolerances.entry, `independent geometric entry cap ${i}`);
      if (row.cap === 'point') {
        check(Math.abs(b[2] - Math.min(b[8], b[9])) < .1, `point cap witness ${i}`); pointCaps++;
      }
      if (row.cap === 'fine') {
        check(b[2] < Math.min(b[8], b[9]) && b[2] < e.fineEntry - 100, `guarded fine cap witness ${i}`); fineCaps++;
      }
    }
  }
  check(active > 0 && parent > 0 && fineCaps > 0, 'missing coverage');
  return { rows: scenario.count, active, parent, pointCaps, fineCaps };
}

export async function buildFineParentNestedFixture() {
  const { ray, window } = await loadRayTransport('specular');
  const { functionRange, selectStageModuleSource } = window.EngineWgslModuleSelector;
  const canonical = ray.createGlobalReliefWGSL();
  const single = specializeSinglePointReliefSource(canonical, functionRange);
  const variants = { full: [canonical, 'full'], single: [single, 'single-point-v3'],
    fused: [fuseSinglePointTraceSample(single, functionRange), 'single-point-v3'],
    pair: [specializePointPairReliefSource(canonical, functionRange), 'point-pair-v3-v4'] };
  const prelude = `@group(0) @binding(2) var<uniform> camera:vec4f;
fn uGravityBodyRadius()->f32{return 6371000.;}
fn uCameraHeight()->f32{return camera.w;}
fn uCamPos()->vec3f{return vec3f(0.);}
fn uBodyCenter()->vec3f{return camera.xyz;}
${functionRange(ray.createRayIntersectionsWGSL(), 'intersectGravityBodyShellRange').text}
`;
  const sources = {};
  for (const [name, [source, capability]] of Object.entries(variants)) {
    if (applyFineParentTraceBounds(source, { capability }) !== source) throw Error('Disabled identity');
    for (const enabled of [false, true]) {
      const code = applyFineParentTraceBounds(source, { enabled, capability });
      sources[`${name}-${enabled ? 'extended' : 'canonical'}.wgsl`] = selectStageModuleSource(prelude + code + ENTRY, 'nestedPointMain');
    }
  }
  const base = decodeGlobalRelief(encodeGlobalRelief(16, 8, new Float32Array(128).fill(100)));
  const fine = createFineRelief(base, [0, 1, 2, 3].map(i => encodeReliefTile({
    x: 37 + i % 2, y: 8 + Math.floor(i / 2), northPole: 100, southPole: 100,
    values: new Float32Array(TILE_SIZE ** 2).fill(300),
  })), { x: 37, y: 8, radius: R });
  const eye = position(45, 10, R + 1000), frame = { bodyCenter: [0, 0, 0], renderOrigin: eye };
  const files = { ...sources, 'camera.bin': bytes([...eye.map(v => -v), 1000]),
    'checks.mjs': `export ${checkNestedResults.toString()}\n` }, scenarios = [];
  for (const [name, centers] of [['v3-inside', [10]], ['v3-outside', [16]],
    ['v4-separated', [16, 17]], ['v4-overlap', [16, 16.03]]]) {
    const actor = createPointRelief(fine, point(centers[0], 500), { radius: R });
    const relief = centers.length === 1 ? actor : composePointReliefCamera(actor,
      createPointRelief(fine, point(centers[1], 700), { radius: R }), { radius: R, moatCells: 2 });
    const old = relief.gpuPacket(R, frame), extended = packFineParentDomainRelief(relief, { radius: R, frame, enabled: true });
    if (old[0] !== (centers.length === 1 ? 3 : 4) || extended.length !== old.length + 16) throw Error('Producer format');
    const rows = [], positions = [];
    const add = (lat, lon, kind, parentPath = false, cap = null) => {
      const expected = nestedExpectation(lat, lon, centers);
      rows.push({ lat, lon, kind, expected, parentPath, cap });
      positions.push(...position(lat, lon, R + 800).map((v, i) => Math.fround(v - eye[i])), 1);
    };
    for (const c of centers) {
      add(45.003, c + .003, 'point-core'); add(45.003, c + .03, 'point-blend');
      add(45.003, c - .03, 'point-blend');
      for (const sign of [-1, 1]) {
        const lon = c + sign * .0402;
        const outside = !nestedExpectation(45, lon, centers).active && c > 15;
        add(45, lon, 'immediately-outside-point', outside, outside ? 'point' : null);
      }
    }
    add(45, 10.2, 'inside-fine-outside-point');
    add(45, 14.75, 'fine-blend');
    add(45, 15.0005, 'fine-transition-guard');
    add(45, 15.003, 'fine-transition-guard');
    add(45, 15.01, 'fine-transition-positive', true, 'fine');
    add(45, 18, 'outside-all-supports', true);
    files[`${name}-canonical.bin`] = bytes(old);
    files[`${name}-extended.bin`] = bytes(extended);
    files[`${name}-positions.bin`] = bytes(positions);
    scenarios.push({ name, version: old[0], centers, count: rows.length, rows,
      variants: centers.length === 1 ? ['full', 'single', 'fused', 'pair'] : ['full', 'pair'],
      parentBound: extended[old[15] + 2], packetWords: old.length });
  }
  return { files, fixture: { schema: 1, entryPoint: 'nestedPointMain', strideWords: 16, completion: 837421,
    scope: 'SYNTHETIC known heights; actual owned global100/fine300/point500/camera700 producer packets. Bounded samples/support only; no scene, image, timing, FPS, native or default acceptance.',
    sourcePolicy: 'Full, pinned single, pinned fused single, pinned pair; domain extension after pins. No paired fusion transform exists.',
    tolerances: { field: 2, weight: .003, entry: 4 }, scenarios,
    hashes: Object.fromEntries(Object.entries(files).map(([name, data]) => [name, sha(data)])) } };
}

export async function stageFineParentNestedQA(destination) {
  if (!destination || !path.isAbsolute(destination)) throw Error('NEW absolute private host tests directory required');
  const dir = path.resolve(destination), repo = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
  if (path.basename(path.dirname(dir)).toLowerCase() !== 'tests'
    || !/^fine-parent-nested-qa-[a-z0-9-]+$/i.test(path.basename(dir))
    || dir.toLowerCase().startsWith(repo.toLowerCase() + path.sep)) throw Error('Use a new private host tests/fine-parent-nested-qa-<id> outside the source tree');
  const { files, fixture } = await buildFineParentNestedFixture();
  await mkdir(dir); // No overwrite, no recursive publication into ordinary dist.
  for (const [name, data] of Object.entries(files)) await writeFile(path.join(dir, name), data, { flag: 'wx' });
  await writeFile(path.join(dir, 'fixture.json'), JSON.stringify(fixture), { flag: 'wx' });
  await writeFile(path.join(dir, 'index.html'), await readFile(new URL('../tests/fine-parent-nested-gpu.html', import.meta.url)), { flag: 'wx' });
  return { output: dir, scenarios: fixture.scenarios.length, rows: fixture.scenarios.reduce((n, s) => n + s.count, 0), shaders: 8 };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  if (process.argv.length !== 3) throw Error('Usage: stage-fine-parent-nested-qa.mjs <NEW absolute private host tests directory>');
  console.log(JSON.stringify(await stageFineParentNestedQA(process.argv[2])));
}
