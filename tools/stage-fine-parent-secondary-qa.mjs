import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { createFineRelief } from '../engine/terrain/fine-relief.mjs';
import { packFineParentDomainRelief } from '../engine/terrain/fine-parent-representation.mjs';
import { assertSinglePointReliefPacket } from '../engine/terrain/relief-source-capability.mjs';
import { applyFineParentTraceBounds } from '../shaders/webgpu/fine-parent-trace-bounds.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const pins = Object.freeze({
  'relief.bin': '13691c932b8f4b8846a9dcc481e84d13737f4647918d53488b89388cad878bbe',
  'uniforms.bin': 'e081e2effcbfed6f39db2dc438a5bd4f0af604993d56c7fe76068134a2fc600d',
  'rays.bin': 'd7d0a937a39a42e643d4084deda0d32bf3203944f7dbd7cf537271a73d801bcd',
});
const COUNT = 5052, MARKER = 837891;

export function analyzeSecondaryDomain(report, count = COUNT) {
  if (!report?.ok || report.state !== 'complete' || report.errors?.length
    || [report.uncapturedErrors, report.validationErrors, report.compilationErrors, report.deviceLosses].some(n => n !== 0)) throw Error('Secondary GPU run incomplete or errored');
  const arms = [report.words, report.comparisonWords];
  if (arms.some(a => !Array.isArray(a) || a.length !== count * 8
    || a.some(n => !Number.isSafeInteger(n) || n < 0 || n > 0xffffffff))) throw Error('Secondary readback extent/words');
  const floats = arms.map(a => new Float32Array(Uint32Array.from(a).buffer));
  let hits = 0, misses = 0, lostHits = 0, gainedHits = 0, rootWordDifferences = 0;
  let maxDistanceDelta = 0, maxResidual = 0;
  const queries = [0, 0], domainPaths = [0, 0];
  for (let i = 0; i < count; i++) {
    const at = i * 8;
    for (const arm of [0, 1]) {
      const w = arms[arm], f = floats[arm];
      if (w[at + 4] !== i || w[at + 5] !== MARKER || w[at + 6] !== arm
        || (w[at + 7] & 65535) > 1025 || (w[at + 7] >>> 16) > (w[at + 7] & 65535)
        || ![...f.subarray(at, at + 4)].every(Number.isFinite)) throw Error('Secondary completion/geometry/query count');
      queries[arm] += w[at + 7] & 65535; domainPaths[arm] += w[at + 7] >>> 16;
      if (f[at] >= 0) maxResidual = Math.max(maxResidual, Math.abs(f[at + 1]));
    }
    const a = floats[0][at], b = floats[1][at];
    hits += Number(a >= 0); misses += Number(a < 0);
    lostHits += Number(a >= 0 && b < 0); gainedHits += Number(a < 0 && b >= 0);
    rootWordDifferences += Number(arms[0][at] !== arms[1][at]);
    if (a >= 0 && b >= 0) maxDistanceDelta = Math.max(maxDistanceDelta, Math.abs(a - b));
  }
  let timing = { status: 'UNAVAILABLE' };
  if (domainPaths[0] !== 0 || queries[0] === 0 || queries[1] === 0) throw Error('Secondary counter authority');
  if (!report.timingUnavailable) {
    const t = report.timing;
    if (t?.samples !== 16 || t.batch !== 8 || !Array.isArray(t.rawMs) || t.rawMs.length !== 2
      || t.rawMs.some(a => !Array.isArray(a) || a.length !== 16 || a.some(x => !(Number.isFinite(x) && x > 0)))) throw Error('Secondary paired timestamps');
    const ms = t.rawMs.map(a => { const sorted = [...a].sort((x, y) => x - y); return (sorted[7] + sorted[8]) / 16; });
    timing = { status: domainPaths[1] === 0 ? 'UNEXERCISED'
      : ms[1] <= ms[0] * .95 ? 'COMPONENT_COST_PASS' : 'COST_REJECT', perDispatchMs: ms, ratio: ms[1] / ms[0] };
  }
  return { count, hits, misses, lostHits, gainedHits, rootWordDifferences, maxDistanceDelta, maxResidual,
    queries, domainPaths, sourcePathExecuted: domainPaths[1] > 0, timing,
    quality: 'Root observations only; changed roots require classification, not visual/first-root acceptance',
    scope: 'Current owned bound/domain on captured secondary rays; not full Specular transport or FPS' };
}

export async function buildSecondaryDomainFixture(input) {
  const captured = {};
  for (const [name, hash] of Object.entries(pins)) {
    const bytes = await readFile(path.join(input, name));
    if (sha(bytes) !== hash) throw Error(`Captured identity differs: ${name}`);
    captured[name] = bytes;
  }
  if (captured['uniforms.bin'].length !== 496 || captured['rays.bin'].length !== COUNT * 32
    || captured['relief.bin'].subarray(-64).some(n => n !== 0)) throw Error('Capture extent/padding');
  const raw = captured['relief.bin'].subarray(0, -64);
  const packet = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
  assertSinglePointReliefPacket(packet);
  if (packet[11] !== 35 || packet[12] !== 12) throw Error('Captured geographic source differs');
  const overview = decodeGlobalRelief(await readFile(path.join(root, 'assets/world/terrain/global/relief-10min.airdem')));
  const tiles = [];
  for (const [x, y] of [[35, 12], [36, 12], [35, 13], [36, 13]]) tiles.push(await readFile(path.join(root,
    `assets/world/terrain/global/tiles-60s/${x}/${y}.airtile`)));
  const fine = createFineRelief(overview, tiles, { x: 35, y: 12, radius: 6371000 });
  const owned = fine.gpuPacket(6371000), d = packet[15];
  if (owned.length !== d || owned[9] !== packet[9]) throw Error('Owned fine extent differs');
  const capturedBits = new Uint32Array(packet.buffer), fineBits = new Uint32Array(owned.buffer);
  for (let i = 0; i < d; i++) if (![0, 6, 15].includes(i) && fineBits[i] !== capturedBits[i]) throw Error(`Owned fine source differs at ${i}`);
  const previousBound = packet[d + 3];
  if (!(owned[6] <= previousBound && owned[6] <= packet[6])) throw Error('Current owned bound is not covered by captured point envelope');
  packet[d + 3] = owned[6];
  // A captured-frame adapter is permitted only after bitwise source validation.
  const extended = packFineParentDomainRelief({ parentRelief: fine, gpuPacket: () => packet.slice() },
    { radius: 6371000, enabled: true });
  assertSinglePointReliefPacket(packet); assertSinglePointReliefPacket(extended);
  const l = await loadRayTransport('specular');
  l.window.EngineFineParentTraceBounds = { applyFineParentTraceBounds };
  const params = { maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false,
    lineLighting: false, cloudTransport: false, reliefSourceCapability: 'single-point-v3',
    reliefDirectionalBounds: true, solarParentDirectionalBounds: true, pointSampleFusion: true };
  const select = l.window.EngineWgslModuleSelector.selectStageModuleSource;
  const files = { 'uniforms.bin': captured['uniforms.bin'], 'rays.bin': captured['rays.bin'],
    'canonical.bin': Buffer.from(packet.buffer), 'extended.bin': Buffer.from(extended.buffer) };
  for (const arm of [0, 1]) {
    const graph = l.manifest.buildSpecularTransportWGSL(l.ray, { ...params, fineParentDomain: arm === 1 });
    const source = graph.files['specular-expand.wgsl'];
    for (const numeric of [false, true]) {
      const signature = 'fn globalReliefTraceSample(pos: vec3f, rd: vec3f, tangentSpeed: f32) -> vec4f {';
      if (source.split(signature).length !== 2) throw Error('Actual trace counter anchor drift');
      let code = source;
      if (numeric) {
        code = 'var<private> secondaryQueries:u32;\nvar<private> secondaryDomainPaths:u32;\n'
          + code.replace(signature, signature + '\n secondaryQueries++;');
        if (arm === 1) {
          const anchor = 'if (parentDomain.w > 0.5) { return';
          if (code.split(anchor).length !== 3) throw Error('Expected two fused inactive-parent branch witnesses');
          code = code.replaceAll(anchor, 'if (parentDomain.w > 0.5) { secondaryDomainPaths++; return');
        }
      }
      files[`${arm ? 'extended' : 'canonical'}-${numeric ? 'numeric' : 'timing'}.wgsl`] = select(code + `
struct SecondaryRay { origin:vec4f, direction:vec4f }
struct SecondaryResult { geometry:vec4f, identity:vec4u }
@group(3) @binding(0) var<storage,read> secondaryRays:array<SecondaryRay>;
@group(3) @binding(1) var<storage,read_write> secondaryResults:array<SecondaryResult>;
@compute @workgroup_size(32) fn secondaryMain(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=arrayLength(&secondaryRays)){return;}
 ${numeric ? 'secondaryQueries=0u;secondaryDomainPaths=0u;' : ''}
 let ray=secondaryRays[id.x];let ro=ray.origin.xyz;let rd=ray.direction.xyz;
 let t=intersectGlobalReliefDistance(ro,rd,0.01,1e12);
 var residual=0.;var weight=0.;var altitude=0.;
 if(t>=0.){let p=ro+rd*t;residual=globalReliefField(p);weight=globalReliefPointSample(p).y;altitude=globalReliefRadialAltitude(p);}
 secondaryResults[id.x]=SecondaryResult(vec4f(t,residual,weight,altitude),vec4u(id.x,${MARKER}u,${arm}u,${numeric ? 'secondaryQueries | (secondaryDomainPaths << 16u)' : '0u'}));
}`, 'secondaryMain');
    }
  }
  return { files, fixture: { schema: 1, count: COUNT, strideWords: 8, marker: MARKER, entryPoint: 'secondaryMain',
    scope: 'Captured frame75 ALL secondary rays; current owned fine bound; no full transport, FPS or image acceptance',
    capturePins: pins, changedCanonicalWords: [{ index: d + 3, before: previousBound, after: owned[6] }],
    parentBound: extended[d + 2], fineBound: owned[6],
    files: Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, sha(bytes)])) } };
}

export async function stageSecondaryDomainFixture(input, destination) {
  if (![input, destination].every(p => p && path.isAbsolute(p))
    || path.basename(path.dirname(destination)) !== 'tests'
    || !/^fine-parent-secondary-qa-[a-z0-9-]+$/.test(path.basename(destination))) throw Error('Absolute captured input and NEW private tests/fine-parent-secondary-qa-* directory required');
  const built = await buildSecondaryDomainFixture(input);
  const html = await readFile(new URL('../tests/fine-parent-secondary-gpu.html', import.meta.url));
  await mkdir(destination);
  for (const [name, bytes] of Object.entries(built.files)) await writeFile(path.join(destination, name), bytes, { flag: 'wx' });
  await writeFile(path.join(destination, 'fixture.json'), JSON.stringify(built.fixture), { flag: 'wx' });
  await writeFile(path.join(destination, 'index.html'), html, { flag: 'wx' });
  return built.fixture;
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [input, destination] = process.argv.slice(2);
  console.log(JSON.stringify(await stageSecondaryDomainFixture(input, destination)));
}
