import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { createPlanetSectorFieldFixture } from './planet-sector-field-gpu-fixture.mjs';
import { createPlanetSectorRangeConsumerWGSL } from '../shaders/webgpu/planet-sector-range.mjs';
import { executeGpuBufferFixture, readExecutedGpuBufferFixture } from './gpu-fixture-execution.mjs';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const MARKER = 0x53524731;
export async function createPlanetSectorRangeFixture(input, { omitConsumer = false } = {}) {
  const field = await createPlanetSectorFieldFixture(input), original = JSON.parse(field.files['fixture.json']);
  const context = { window: {} }; vm.createContext(context);
  vm.runInContext(await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8'), context);
  const { functionRange, selectStageModuleSource } = context.window.EngineWgslModuleSelector;
  const entry = functionRange(original.code, 'sectorFieldMain');
  const split = entry.text.indexOf(' let normal=globalReliefNormal(pos);');
  if (split < 0) throw Error('Field fixture entry boundary drift');
  const prefix = entry.text.slice(0, split).replace('fn sectorFieldMain', 'fn sectorRangeMain')
    .replace(/if\(id.x>=\d+u\)\{return;\}/, `if(id.x>=${field.reference.count * 2}u){return;}\n let row=id.x/2u;`)
    .replaceAll('id.x<', 'row<').replaceAll('[id.x]', '[row]').replaceAll('let n=id.x-', 'let n=row-').replaceAll('if(id.x>=', 'if(row>=');
  // The initial invocation guard uses the full paired row count, not seed row.
  const header = prefix.replace(`if(row>=${field.reference.count * 2}u)`, `if(id.x>=${field.reference.count * 2}u)`);
  const support = original.code.slice(0, entry.start).replace(/@compute\s*@workgroup_size\(32\)\s*$/, '')
    + original.code.slice(entry.end) + createPlanetSectorRangeConsumerWGSL();
  function source(candidate) {
    const root = !candidate ? 'intersectGlobalReliefDistance(ro,rd,0.01,1.0e12)'
      : omitConsumer ? '-1.0' : 'intersectGlobalReliefSectorDistance(0u,ro,rd,bodyRo,0.01,1.0e12)';
    return selectStageModuleSource(support + '@compute @workgroup_size(32)\n' + header + `
 let normal=globalReliefNormal(pos);var ro=pos+normal*20.0;var rd=-normal;
 if(id.x%2u==1u){ro=pos+normalize(pos-uBodyCenter())*2.0;rd=normalize(u.sunDirIntensity.xyz);}
 let bodyRo=normalize(uCamPos()-uBodyCenter())*(uGravityBodyRadius()+uCameraHeight())+ro-uCamPos();
 let root=${root};
 let rootPos=ro+rd*max(root,0.0);let fieldValue=globalReliefField(rootPos);
 var rootNormal=vec3f(0.0);if(root>=0.0){rootNormal=globalReliefNormal(rootPos);}
 let point=globalReliefPointSample(rootPos);
 singlePointNumericResults[id.x]=SinglePointNumericResult(vec4f(root,fieldValue,point),
  vec4f(rootNormal,0.0),vec4f(normal,0.0),vec4u(id.x,cubeCoverData[0].y,0u,${MARKER}u));
}
`, 'sectorRangeMain');
  }
  const baseline = source(false), candidate = source(true), count = field.reference.count * 2;
  const fixture = { ...original, entryPoint: 'sectorRangeMain', code: baseline, comparisonCode: candidate,
    buffers: original.buffers.map(buffer => buffer.id === 'result' ? { ...buffer, size: count * 64 } : buffer),
    dispatch: [Math.ceil(count / 32), 1, 1], outputBytes: count * 64,
    completion: { strideWords: 16, offsetWords: 15, value: MARKER } };
  const reference = { count, seedCount: field.reference.count, capturedSeeds: field.reference.capturedRows,
    raysPerSeed: ['outward-normal-20m/down', 'original-surface-sun-bias2m'],
    fieldSourceSHA256: field.reference.currentCanonicalSourceSHA256,
    baselineSHA256: sha(baseline), candidateSHA256: sha(candidate), omitConsumer,
    numericGate: 'Exact all words: distance, residual, point sample/weight, normal, seed normal, completion. Baseline residual gate is separately FAIL and not waived.',
    scope: 'Isolated current canonical root range consumer, not terrain masks, ordinary frame/HDR/startup/native/FPS.' };
  return { files: { ...field.files, 'fixture.json': Buffer.from(JSON.stringify(fixture)),
    'reference.json': Buffer.from(JSON.stringify(reference, null, 2)) }, reference };
}
export function verifyPlanetSectorRangeReport(report, reference) {
  if (report.status !== 'PASS' || report.errors?.length !== 0 || report.completionRecords !== reference.count
    || report.words?.length !== reference.count * 16 || report.comparisonWords?.length !== report.words.length
    || [...report.words, ...report.comparisonWords].some(value => !Number.isInteger(value) || value < 0 || value > 0xffffffff)) throw Error('Paired range report shape');
  let differences = 0, hits = 0, misses = 0, firstDifference = null;
  const bits = new DataView(new ArrayBuffer(4)), float = word => { bits.setUint32(0, word, true); return bits.getFloat32(0, true); };
  for (let row = 0; row < reference.count; row++) {
    const start = row * 16;
    for (const words of [report.words, report.comparisonWords]) {
      if (words[start + 12] !== row || words[start + 15] !== MARKER || words[start + 13] !== 1) throw Error('Paired range completion');
      if (words.slice(start, start + 12).some(word => !Number.isFinite(float(word)))) throw Error('Nonfinite paired range geometry');
    }
    const root = float(report.words[start]); if (root >= 0) hits++; else misses++;
    for (let column = 0; column < 16; column++) if (report.words[start + column] !== report.comparisonWords[start + column]) {
      differences++; firstDifference ??= { row, column, baseline: float(report.words[start + column]), candidate: float(report.comparisonWords[start + column]) };
    }
  }
  if (!hits || !misses) throw Error('Paired range corpus must contain hits and misses');
  const timing = report.timing;
  if (!timing || timing.samples !== 16 || timing.batch !== 8 || !Array.isArray(timing.rawMs) || timing.rawMs.length !== 2
    || timing.rawMs.some(values => !Array.isArray(values) || values.length !== 16)
    || timing.medianPerDispatchMs?.length !== 2 || timing.medianPerDispatchMs.some(value => !Number.isFinite(value) || value <= 0)) throw Error('Incomplete paired GPU timings');
  for (let arm = 0; arm < 2; arm++) {
    if (timing.rawMs[arm].some(value => !Number.isFinite(value) || value <= 0)) throw Error('Invalid paired GPU samples');
    const sorted = [...timing.rawMs[arm]].sort((a, b) => a - b), median = (sorted[7] + sorted[8]) / 16;
    if (Math.abs(median - timing.medianPerDispatchMs[arm]) > 1e-10 * Math.max(1, median)) throw Error('Paired GPU median mismatch');
  }
  const ratio = timing.medianPerDispatchMs[1] / timing.medianPerDispatchMs[0], costPass = ratio <= .95;
  return { status: differences || !costPass ? 'FAIL' : 'PASS', numeric: differences ? 'FAIL' : 'PASS',
    kernelCost: costPass ? 'PASS' : 'FAIL', costThreshold: 'candidate/baseline <= 0.95; isolated query kernel only', differences, firstDifference, hits, misses,
    kernelMedianMillis: timing.medianPerDispatchMs,
    candidateRatio: ratio,
    scope: reference.scope, baselineResidualGate: 'FAIL retained from canonical field gate; not tested or waived by equality' };
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [mode, input, output, argument, ...extra] = process.argv.slice(2), omitConsumer = mode?.endsWith('-omitted');
  if (!input || !output || extra.length || !['generate', 'run', 'verify', 'generate-omitted', 'run-omitted', 'verify-omitted'].includes(mode)) throw Error('Expected mode input-directory output-directory [executor/report]');
  const data = await createPlanetSectorRangeFixture(resolve(input), { omitConsumer }), dir = resolve(output);
  if (mode.startsWith('generate')) {
    await mkdir(dir, { recursive: true });for(const [name, bytes]of Object.entries(data.files)) await writeFile(join(dir,name),bytes);
    console.log(JSON.stringify(data.reference));
  } else if (mode.startsWith('run')) console.log(await executeGpuBufferFixture(dir, argument, data.files));
  else {
    const result = verifyPlanetSectorRangeReport(await readExecutedGpuBufferFixture(dir,argument,data.files),data.reference);
    console.log(JSON.stringify(result));if(result.status!=='PASS')process.exitCode=1;
  }
}
