import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import vm from 'node:vm';
import { buildCapturedSunComponentFixture } from './captured-sun-component-fixture.mjs';
import { applyReliefOutwardComponents } from '../shaders/webgpu/relief-outward-components.mjs';
const ROOT = resolve(import.meta.dirname, '..');
const hash = value => createHash('sha256').update(value).digest('hex');

export async function buildCapturedOutwardGuardFixture(compressed) {
  const base = await buildCapturedSunComponentFixture(compressed);
  const context = { window: {} }; vm.createContext(context);
  vm.runInContext(await readFile(join(ROOT, 'shaders/webgpu/wgsl-module-selector.js'), 'utf8'), context);
  const { functionRange, selectStageModuleSource } = context.window.EngineWgslModuleSelector;
  const entry = functionRange(base.code, 'main'), attributes = '@compute @workgroup_size(32) ';
  const before = base.code.slice(0, entry.start);
  if (!before.endsWith(attributes)) throw Error('Outward entry annotation seam');
  const sun = entry.text.match(/let rd=normalize\((vec3f\([^\n]+?\))\);/)?.[1];
  if (!sun) throw Error('Captured Sun direction seam');
  let code = before.slice(0, -attributes.length) + base.code.slice(entry.end);
  const reference = functionRange(code, 'intersectGlobalReliefDistance').text
    .replace('fn intersectGlobalReliefDistance(', 'fn outwardReferenceRoot(');
  code = applyReliefOutwardComponents(code, functionRange) + '\n' + reference;
  const sample = functionRange(code, 'globalReliefTraceSample');
  code = code.slice(0, sample.start) + sample.text.replace('{', '{ outwardTraceQueries++;') + code.slice(sample.end);
  code += `
var<private> outwardTraceQueries:u32=0u;
@compute @workgroup_size(32) fn main(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=arrayLength(&queries)){return;}
 let q=queries[id.x];var ro=q.origin.xyz;var rd=q.direction.xyz;
 if(q.interval.w>.5){
   rd=normalize(${sun});
   let position=q.origin.xyz+q.direction.xyz*q.interval.x;
   ro=position+normalize(position-uBodyCenter())*2.;
 }
 results[id.x*3u]=vec4f(-2.,-2.,0.,0.);results[id.x*3u+1u]=vec4f(0.);
 results[id.x*3u+2u]=vec4f(1234567.,f32(id.x),q.interval.x,length(rd));
 if(q.interval.w>.5 && !(dot(q.normal.xyz,rd)>.0001)){return;}
 outwardTraceQueries=0u;let original=outwardReferenceRoot(ro,rd,.01,1.e12);
 let originalQueries=outwardTraceQueries;outwardTraceQueries=0u;
 let candidate=intersectGlobalReliefDistance(ro,rd,.01,1.e12);
 let candidateQueries=outwardTraceQueries;
 results[id.x*3u]=vec4f(original,candidate,f32(originalQueries),f32(candidateQueries));
 results[id.x*3u+1u]=vec4f(select(0.,1.,reliefOutwardComponentsMiss(ro,rd,.01)),0.,0.,0.);
}`;
  code = selectStageModuleSource(code, 'main');
  const timingCodes = {};
  const mainRange = functionRange(code, 'main');
  const timingPrefix = code.slice(0, mainRange.start - attributes.length) + code.slice(mainRange.end);
  for (const [arm, root] of [['baseline', 'outwardReferenceRoot'], ['candidate', 'intersectGlobalReliefDistance']]) {
    const timingEntry = `
@compute @workgroup_size(32) fn main(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=arrayLength(&queries)){return;}
 let q=queries[id.x];var ro=q.origin.xyz;var rd=q.direction.xyz;
 if(q.interval.w>.5){rd=normalize(${sun});let position=q.origin.xyz+q.direction.xyz*q.interval.x;ro=position+normalize(position-uBodyCenter())*2.;}
 var root=-2.;if(!(q.interval.w>.5) || dot(q.normal.xyz,rd)>.0001){root=${root}(ro,rd,.01,1.e12);}
 results[id.x*3u]=vec4f(root,0.,0.,0.);results[id.x*3u+1u]=vec4f(0.);
 results[id.x*3u+2u]=vec4f(1234567.,f32(id.x),q.interval.x,length(rd));
}`;
    const uninstrumented = timingPrefix.replace('var<private> outwardTraceQueries:u32=0u;', '')
      .replace(' outwardTraceQueries++;', '');
    timingCodes[arm] = selectStageModuleSource(uninstrumented + timingEntry, 'main');
    if (timingCodes[arm].includes('outwardTraceQueries')) throw Error('Instrumented cost kernel');
  }
  const count = base.fixture.cases[0].count, source = new Float32Array(base.buffers.rays.buffer);
  const buffers = [], cases = [];
  for (const [name, mode] of [['sun', 1], ['expand', 0]]) {
    const rays = source.slice(); for (let i = 0; i < count; i++) rays[i * 16 + 11] = mode;
    const inputs = { ...base.buffers, rays: new Uint8Array(rays.buffer) };
    const descriptor = (key, bytes) => ({ file: name + '-' + key + '.bin', bytes: bytes.byteLength, sha256: hash(bytes) });
    cases.push({ name, count, indices: base.fixture.cases[0].indices, seeds: base.fixture.cases[0].seeds,
      ...Object.fromEntries(Object.entries(inputs).map(([key, bytes]) => [key, descriptor(key, bytes)])) });
    buffers.push(inputs);
  }
  const fixture = { schema: 1, source: { ...base.fixture.source,
    scope: 'Paired exact captured Sun/Expand global roots and trace-entry counts; experimental outward-component guard, no whole-body or performance acceptance' },
    shaderSha256: hash(code), cases };
  const costFixture = { ...fixture, timing: { dispatchesPerSample: 16, rounds: 8,
    arms: Object.fromEntries(Object.entries(timingCodes).map(([name, source]) => [name, { file: name + '.wgsl', sha256: hash(source) }])) } };
  return { code, buffers, timingCodes, fixture, costFixture };
}

export function analyzeCapturedOutwardGuard(report, fixture) {
  if (report?.schema !== 1 || report.status !== 'GPU_COMPLETE' || report.phase !== 'complete'
      || !Array.isArray(report.errors) || report.errors.length || report.cases?.length !== fixture.cases.length
      || !isDeepStrictEqual(report.source, fixture.source) || report.shaderSha256 !== fixture.shaderSha256
      || report.fixtureSha256 !== hash(JSON.stringify(fixture, null, 2))) throw Error('Outward GPU provenance/completion');
  const cases = fixture.cases.map((spec, index) => {
    const row = report.cases[index];
    if (row?.name !== spec.name || row.count !== spec.count || row.omittedWords !== spec.count * 12
        || row.values?.length !== spec.count * 12 || !row.values.every(Number.isFinite)) throw Error('Outward GPU output/poison');
    let changedRoots = 0, originalQueries = 0, candidateQueries = 0, shortcuts = 0, hits = 0;
    for (let i = 0; i < spec.count; i++) {
      const at = i * 12, v = row.values;
      if (v[at + 8] !== 1234567 || v[at + 9] !== i || v[at + 10] !== spec.seeds[i]) throw Error('Outward query marker');
      if (!Object.is(v[at], v[at + 1])) changedRoots++;
      if (v[at] > 0) hits++;
      for (const k of [2, 3]) if (!Number.isSafeInteger(v[at + k]) || v[at + k] < 0) throw Error('Outward query counter');
      originalQueries += v[at + 2]; candidateQueries += v[at + 3]; if (v[at + 4] === 1) shortcuts++;
    }
    return { name: spec.name, rays: spec.count, changedRoots, hits, shortcuts, originalQueries, candidateQueries };
  });
  return { status: cases.some(c => c.changedRoots) ? 'FAIL' : 'OBSERVED_EQUAL', cases, runtimeAdmission: false,
    limitation: 'Fixed captured global-root equality/counts only; no geometric domain certificate, timed gain, whole-scene/native/default acceptance' };
}

export function analyzeCapturedOutwardCost(report, fixture) {
  if (report?.schema !== 1 || report.status !== 'GPU_COMPLETE' || report.phase !== 'complete'
      || !Array.isArray(report.errors) || report.errors.length || report.cases?.length !== fixture.cases.length
      || !isDeepStrictEqual(report.source, fixture.source) || !isDeepStrictEqual(report.arms, fixture.timing.arms)
      || report.fixtureSha256 !== hash(JSON.stringify(fixture, null, 2))) throw Error('Outward cost provenance/completion');
  const percentile = (values, p) => { const sorted = [...values].sort((a, b) => a - b), n = (sorted.length - 1) * p, k = Math.floor(n);
    return sorted[k] + (sorted[Math.ceil(n)] - sorted[k]) * (n - k); };
  const cases = fixture.cases.map((spec, index) => {
    const row = report.cases[index];
    if (row?.name !== spec.name || row.count !== spec.count || row.omittedWords !== spec.count * 12
        || !/^[a-f0-9]{64}$/.test(row.outputSha256)) throw Error('Outward cost output identity/poison');
    const stats = {};
    for (const arm of ['baseline', 'candidate']) {
      const values = row.samples?.[arm];
      if (!Array.isArray(values) || values.length !== 16 || !values.every(v => Number.isFinite(v) && v > 0)) throw Error('Outward cost bounded samples');
      stats[arm] = { median: percentile(values, .5), p95: percentile(values, .95) };
      if (!isDeepStrictEqual(stats[arm], row.statistics?.[arm])) throw Error('Outward cost statistics drift');
    }
    return { name: spec.name, ...stats, medianRatio: stats.candidate.median / stats.baseline.median,
      p95Ratio: stats.candidate.p95 / stats.baseline.p95 };
  });
  return { status: 'OBSERVED', cases, runtimeAdmission: false,
    limitation: 'Uninstrumented same-device ABBA global-component timings, not whole Solar/frame/FPS, locked clocks, portability or numeric-domain acceptance' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [command, capture, path, rawReport] = process.argv.slice(2);
  const built = await buildCapturedOutwardGuardFixture(await readFile(capture));
  if (command === 'stage' && path) {
    await mkdir(path, { recursive: true });
    await writeFile(join(path, 'fixture.json'), JSON.stringify(built.fixture, null, 2));
    await writeFile(join(path, 'cost-fixture.json'), JSON.stringify(built.costFixture, null, 2));
    await writeFile(join(path, 'root.wgsl'), built.code);
    await writeFile(join(path, 'index.html'), await readFile(join(ROOT, 'tests/point-root-qualification-gpu.html')));
    await writeFile(join(path, 'cost.html'), await readFile(join(ROOT, 'tests/outward-guard-cost-gpu.html')));
    for (const [name, source] of Object.entries(built.timingCodes)) await writeFile(join(path, name + '.wgsl'), source);
    for (let i = 0; i < built.buffers.length; i++) for (const [name, bytes] of Object.entries(built.buffers[i])) {
      await writeFile(join(path, built.fixture.cases[i][name].file), bytes);
    }
    console.log(JSON.stringify({ shaderSha256: built.fixture.shaderSha256, rays: built.fixture.cases.map(c => c.count) }));
  } else if (['analyze', 'analyze-cost'].includes(command) && path && rawReport) {
    const fixture = command === 'analyze-cost' ? built.costFixture : built.fixture;
    if (!isDeepStrictEqual(JSON.parse(await readFile(path, 'utf8')), fixture)) throw Error('Outward executed fixture drift');
    const analyze = command === 'analyze-cost' ? analyzeCapturedOutwardCost : analyzeCapturedOutwardGuard;
    console.log(JSON.stringify(analyze(JSON.parse(await readFile(rawReport, 'utf8')), fixture), null, 2));
  } else throw Error('Usage: captured-outward-guard-fixture.mjs stage <capture.gz> <directory> | analyze <capture.gz> <fixture.json> <gpu.json>');
}
