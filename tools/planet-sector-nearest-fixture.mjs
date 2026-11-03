import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { createPlanetSectorFieldFixture } from './planet-sector-field-gpu-fixture.mjs';
import { createPlanetSectorNearestWGSL } from '../shaders/webgpu/planet-sector-nearest.mjs';
import { executeGpuBufferFixture, readExecutedGpuBufferFixture } from './gpu-fixture-execution.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const MARKER = 0x4e525431;
const CAPTURE = 'e5cad61f1004bc78052405d35316d7f8c435c53460d0775205e79b3d53c49820';
const RAYS = 'f31d227db0d86798e67b85a4d336d490414a44eea4be04fd3e1f429cce6170dd';
const ALL_RAYS = 'd7d0a937a39a42e643d4084deda0d32bf3203944f7dbd7cf537271a73d801bcd';
const CANONICAL = '3034546d99c6162cc706614db77acdac041b7fbc26f6a3141a7079cd09e00859';
const UNIFORMS = 'e081e2effcbfed6f39db2dc438a5bd4f0af604993d56c7fe76068134a2fc600d';
const RELIEF = '43e4817471b409aed519ca0523c38bb5e46a099668a10fcff4a54b3bd6285c64';
async function bounded(path, max) {
  if ((await stat(path)).size > max) throw Error('Nearest fixture input budget');
  const data = await readFile(path); if (data.length > max) throw Error('Nearest fixture input budget'); return data;
}

/** Actual recorded secondary rays, with an explicitly supplied CURRENT shader.
 * The historical captured final body hit is not an oracle for this global-only query. */
export async function createPlanetSectorNearestFixture(input, rayDirectory, canonicalFile, { omitConsumer = false, outgoingOnly = false } = {}) {
  if (typeof outgoingOnly !== 'boolean') throw TypeError('Nearest outgoing policy');
  const field = await createPlanetSectorFieldFixture(input);
  const canonical = (await bounded(canonicalFile, 4 * 1024 * 1024)).toString('utf8');
  if (sha(canonical) !== CANONICAL) throw Error('Expected released canonical shader SHA');
  for (const marker of ['pointParentElision:exact-weight-one', 'pointSampleFusion:v3-single-invocation', 'singlePointReliefSource:v3-parent1-no-camera'])
    if (!canonical.includes(marker)) throw Error('Current canonical shader qualification missing: ' + marker);
  const reference = JSON.parse(await bounded(join(rayDirectory, 'reference.json'), 1024 * 1024));
  const rays = await bounded(join(rayDirectory, 'rays.bin'), 4 * 1024 * 1024);
  // Reuse the already authenticated source packet instead of duplicating its
  // 12MB payload for every ray population. Captured hashes must still match.
  const full = Buffer.from(field.files['relief.bin']);
  const uniforms = Buffer.from(field.files['uniforms.bin']);
  const relief = full.subarray(0, full.length - 64);
  const allActive = reference.population === 'all-active';
  if (reference.captureSHA256 !== CAPTURE || reference.sourceFrame !== 75 || reference.count !== (allActive ? 5052 : 3418)
    || rays.length !== reference.count * 32 || sha(rays) !== (allActive ? ALL_RAYS : RAYS) || sha(uniforms) !== UNIFORMS || sha(relief) !== RELIEF
    || reference.inputSHA256?.['rays.bin'] !== sha(rays)
    || reference.inputSHA256?.['uniforms.bin'] !== sha(uniforms)
    || reference.inputSHA256?.['relief.bin'] !== sha(relief)
    || !uniforms.equals(Buffer.from(field.files['uniforms.bin']))) throw Error('Actual ray/frame input identity mismatch');
  if (full.length !== relief.length + 64 || !full.subarray(0, relief.length).equals(relief)
    || full.subarray(relief.length).some(v => v !== 0)) throw Error('Actual ray/sector source mismatch');
  const context = { window: {} }; vm.createContext(context);
  vm.runInContext(await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8'), context);
  const select = context.window.EngineWgslModuleSelector.selectStageModuleSource;
  const support = canonical + createPlanetSectorNearestWGSL({ outgoingOnly }) + `
struct NearestRay { origin:vec4f, direction:vec4f }
struct NearestResult { geometry:vec4f, work:vec4u, identity:vec4u }
@group(3) @binding(0) var<storage,read> nearestRays:array<NearestRay>;
@group(3) @binding(1) var<storage,read_write> nearestResults:array<NearestResult>;
@group(3) @binding(2) var<storage,read> cubeCoverData:array<vec4u>;
`;
  const source = candidate => select(support + `
@compute @workgroup_size(32) fn nearestMain(@builtin(global_invocation_id) id:vec3u){
  if(id.x>=arrayLength(&nearestRays)){return;}
  let ray=nearestRays[id.x];let ro=ray.origin.xyz;let rd=ray.direction.xyz;
  let bodyRo=normalize(uCamPos()-uBodyCenter())*(uGravityBodyRadius()+uCameraHeight())+ro-uCamPos();
  var root=-1.0;var work=vec4u(0u);
${candidate ? omitConsumer ? '  root=-1.0;'
    : `  let result=intersectGlobalReliefNearestSector(0u,ro,rd,bodyRo,0.01,1.0e12);
  root=result.t;work=vec4u(result.visitedNodes,result.rootQueries,result.fallback,result.status);`
    : '  root=intersectGlobalReliefDistance(ro,rd,0.01,1.0e12);'}
  var residual=0.0;var weight=0.0;var altitude=0.0;
  if(root>=0.0){let p=ro+rd*root;residual=globalReliefField(p);weight=globalReliefPointSample(p).y;altitude=globalReliefRadialAltitude(p);}
  nearestResults[id.x]=NearestResult(vec4f(root,residual,weight,altitude),work,
    vec4u(id.x,cubeCoverData[0].y,${candidate ? 1 : 0}u,${MARKER}u));
}
`, 'nearestMain');
  const baseline = source(false), candidate = source(true), count = reference.count;
  const fixture = { schema: 1, entryPoint: 'nearestMain', code: baseline, comparisonCode: candidate,
    buffers: [{ id: 'uniforms', path: 'uniforms.bin', kind: 'uniform' },
      { id: 'relief', path: 'relief.bin', kind: 'storage' }, { id: 'rays', path: 'rays.bin', kind: 'storage' },
      { id: 'bank', path: 'bank.bin', kind: 'storage' }, { id: 'result', size: count * 48, kind: 'storage' }],
    groups: [[{ binding: 0, buffer: 'uniforms' }, { binding: 18, buffer: 'relief' }], [], [],
      [{ binding: 0, buffer: 'rays' }, { binding: 1, buffer: 'result' }, { binding: 2, buffer: 'bank' }]],
    dispatch: [Math.ceil(count / 32), 1, 1], output: 'result', outputBytes: count * 48,
    completion: { strideWords: 12, offsetWords: 11, value: MARKER } };
  const proof = { count, ...(allActive ? { population: 'all-active' } : {}), sourceFrame: 75, captureSHA256: CAPTURE, canonicalSHA256: sha(canonical),
    baselineSHA256: sha(baseline), candidateSHA256: sha(candidate), raysSHA256: sha(rays),
    packetSHA256: sha(full), bankSHA256: sha(field.files['bank.bin']), omitConsumer, ...(outgoingOnly ? { outgoingOnly: true } : {}),
    scope: 'Current released global relief root on actual historical secondary rays; not full masked body/transport/image/FPS' };
  return { files: { 'fixture.json': JSON.stringify(fixture), 'reference.json': JSON.stringify(proof, null, 2),
    'uniforms.bin': uniforms, 'relief.bin': full, 'rays.bin': rays, 'bank.bin': field.files['bank.bin'] }, reference: proof };
}

export function analyzePlanetSectorNearest(report, reference) {
  const count = reference?.count;
  if (report.status !== 'PASS' || report.errors?.length !== 0 || report.completionRecords !== count
    || !Array.isArray(report.words) || report.words.length !== count * 12
    || !Array.isArray(report.comparisonWords) || report.comparisonWords.length !== count * 12) throw Error('Nearest execution shape');
  const floats = words => { const bits = Uint32Array.from(words); return new Float32Array(bits.buffer); };
  const a = floats(report.words), b = floats(report.comparisonWords);
  let classDifferences = 0, rootWordDifferences = 0, maxDistanceDelta = 0, hits = 0, misses = 0;
  let visitedNodes = 0, rootQueries = 0, fallbacks = 0, maxResidual = 0, nonfallbackRootRows = 0;
  for (let i = 0; i < count; i++) {
    const at = i * 12;
    for (const [arm, words, f] of [[0, report.words, a], [1, report.comparisonWords, b]]) {
      if (words.slice(at, at + 12).some(v => !Number.isSafeInteger(v) || v < 0 || v > 0xffffffff)
        || words[at + 8] !== i || words[at + 9] !== 1 || words[at + 10] !== arm || words[at + 11] !== MARKER
        || [...f.subarray(at, at + 4)].some(v => !Number.isFinite(v))) throw Error('Nearest geometry/completion corruption');
    }
    hits += Number(a[at] >= 0); misses += Number(a[at] < 0);
    classDifferences += Number((a[at] >= 0) !== (b[at] >= 0));
    rootWordDifferences += Number(report.words[at] !== report.comparisonWords[at]);
    if (a[at] >= 0 && b[at] >= 0) maxDistanceDelta = Math.max(maxDistanceDelta, Math.abs(a[at] - b[at]));
    if (report.comparisonWords[at + 4] > 2048 || report.comparisonWords[at + 5] > 513
      || report.comparisonWords[at + 6] > 1 || report.comparisonWords[at + 7] > 2) throw Error('Nearest work counters');
    visitedNodes += report.comparisonWords[at + 4]; rootQueries += report.comparisonWords[at + 5];
    nonfallbackRootRows += Number(report.comparisonWords[at + 6] === 0 && report.comparisonWords[at + 5] > 0);
    fallbacks += report.comparisonWords[at + 6]; maxResidual = Math.max(maxResidual, Math.abs(b[at + 1]));
  }
  const timing = report.timing;
  if (timing?.samples !== 16 || timing.batch !== 8 || timing.rawMs?.length !== 2
    || !Array.isArray(timing.medianPerDispatchMs) || timing.medianPerDispatchMs.length !== 2
    || timing.medianPerDispatchMs.some(v => !(Number.isFinite(v) && v > 0))
    || timing.rawMs.some(v => v.length !== 16 || v.some(x => !(Number.isFinite(x) && x > 0)))) throw Error('Nearest timing samples');
  const medians = timing.rawMs.map(values => { const v = [...values].sort((x, y) => x - y); return (v[7] + v[8]) / 16; });
  if (medians.some((v, i) => Math.abs(v - timing.medianPerDispatchMs?.[i]) > 1e-10 * Math.max(1, v))) throw Error('Nearest timing median mismatch');
  const ratio = medians[1] / medians[0];
  const sourcePathExecuted = nonfallbackRootRows > 0;
  return { status: classDifferences || !hits || !sourcePathExecuted || ratio > .95 ? 'REJECT' : 'COMPONENT_ONLY',
    classDifferences, rootWordDifferences, maxDistanceDelta, maxResidual, hits, misses,
    visitedNodes, rootQueries, fallbacks, nonfallbackRootRows, kernelMs: medians, ratio,
    cost: ratio <= .95 ? 'PASS' : 'FAIL',
    sourcePathExecuted,
    quality: 'UNACCEPTED: geometric classes/residual/distance are observations, not first-root/image/native proof', scope: reference.scope };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [mode, input, rays, source, output, executorOrReport] = process.argv.slice(2);
  if (!/^(generate|run|verify)(-omitted)?(-outgoing)?$/.test(mode)
    || ![input, rays, source, output].every(Boolean)) throw Error('mode input rays canonical-source output [executor/report] required');
  const data = await createPlanetSectorNearestFixture(resolve(input), resolve(rays), resolve(source),
    { omitConsumer: mode.includes('-omitted'), outgoingOnly: mode.endsWith('-outgoing') });
  if (mode.startsWith('generate')) {
    await mkdir(output, { recursive: true });
    for (const [name, bytes] of Object.entries(data.files)) await writeFile(join(output, name), bytes, { flag: 'wx' });
    console.log(JSON.stringify(data.reference));
  } else if (mode.startsWith('run')) console.log(await executeGpuBufferFixture(resolve(output), executorOrReport, data.files));
  else console.log(JSON.stringify(analyzePlanetSectorNearest(await readExecutedGpuBufferFixture(resolve(output), executorOrReport, data.files), data.reference), null, 2));
}
