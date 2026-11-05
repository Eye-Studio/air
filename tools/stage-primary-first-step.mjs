import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
export async function buildPrimaryFirstStep(input) {
  const pins = { 'canonical.bin': 'f89ef1f8b3cc797479832525602dba328d461ed1ec1dfa5bbe100b48ca41b3e4',
    'uniforms.bin': 'e081e2effcbfed6f39db2dc438a5bd4f0af604993d56c7fe76068134a2fc600d',
    'canonical-timing.wgsl': 'dc93cdd93c5ddff9e5ee244f82b8a80aba357d7a1a940e0f0edb9c169cfe1334' };
  const inputs = {};
  for (const [name, pin] of Object.entries(pins)) {
    inputs[name] = await readFile(path.join(input, name));
    if (sha(inputs[name]) !== pin) throw Error('Pinned first-step input differs: ' + name);
  }
  const l = await loadRayTransport('specular'), range = l.window.EngineWgslModuleSelector.functionRange;
  let source = inputs['canonical-timing.wgsl'].toString('utf8');
  const root = range(source, 'intersectGlobalReliefDistance').text;
  const stop = root.indexOf('  if (abs(f) <= max(0.05, abs(t) * 1.0e-6))');
  const rateStart = root.indexOf('    var rate = trace.y * rdLen;');
  const rateStop = root.indexOf('    let nextTrace =', rateStart);
  if (stop < 0 || rateStart < stop || rateStop < rateStart) throw Error('Canonical first-step seam');
  let first = root.slice(0, stop).replace('fn intersectGlobalReliefDistance(', 'fn firstStepObserve(')
    .replace('-> f32 {', '-> vec4f {').replace('let miss = -1.0;', 'let miss = vec4f(-1.0);');
  first += `if(abs(f)<=max(.05,abs(t)*1e-6)){return vec4f(t,t,t,0.0);}\n`
    + root.slice(rateStart, rateStop)
    + 'return vec4f(t,min(t+min(abs(f)/rate,trace.z/rdLen),tExit),tNext,f);\n}\n';
  const common = l.ray.createRayProGBufferCommonWGSL();
  for (const name of ['uCamForward', 'uCamRight', 'uCamUp', 'uFov', 'uAperture', 'uFocusDist', 'uResolution', 'uEyeOffsetX']) {
    if (!source.includes('fn ' + name + '(')) source += '\n' + range(l.source, name).text;
  }
  for (const name of ['proCameraRay', 'proScreenUv']) source += '\n' + range(common, name).text;
  if (!source.includes('fn coverageSampleFramebufferOffset(')) source += l.ray.createCoverageSamplePatternWGSL();
  source += first + `
fn firstStepForPixel(pixel:vec2i)->vec4f{
 let rd=proCameraRay(proScreenUv(pixel,vec2u(788u,559u)),vec2f(0.0),0.0);
 return firstStepObserve(uCamPos(),rd,.01,1e12);
}
`;
  source = l.window.EngineWgslModuleSelector.selectStageModuleSource(source, 'firstStepForPixel');
  source += `
@group(3) @binding(2) var<storage,read_write> firstStepGroups:array<u32>;
@group(3) @binding(3) var<uniform> firstStepControl:vec4u;
var<workgroup> stats:array<atomic<u32>,9>;
@compute @workgroup_size(64) fn firstStepMain(@builtin(global_invocation_id) gid:vec3u,
 @builtin(local_invocation_index) lane:u32,@builtin(workgroup_id) group:vec3u){
 if(firstStepControl.x!=0u && group.x==0u){return;}
 if(lane<9u){atomicStore(&stats[lane],select(0u,bitcast<u32>(1e30),lane==5u||lane==7u));}
 workgroupBarrier();
 if(gid.x<220640u){
  let pixel=vec2i(i32(gid.x%788u),279+i32(gid.x/788u));
  let result=firstStepForPixel(pixel);
  atomicAdd(&stats[0],1u);
  if(any(result!=result)||any(abs(result)>vec4f(1e29))||result.x<0.0||result.y<result.x||result.z<result.x){
   atomicAdd(&stats[4],1u);
  }else if(result.w==0.0){atomicAdd(&stats[3],1u);
  }else{
   let prefix=select(7.01391643022487,7.85646179595005,pixel.x>=394);
   if(prefix>result.y){atomicAdd(&stats[1],1u);}
   if(prefix>result.z){atomicAdd(&stats[2],1u);}
   atomicMin(&stats[5],bitcast<u32>(result.y));atomicMax(&stats[6],bitcast<u32>(result.y));
   atomicMin(&stats[7],bitcast<u32>(result.z));atomicMax(&stats[8],bitcast<u32>(result.z));
  }
 }
 workgroupBarrier();
 if(lane<9u){firstStepGroups[group.x*12u+lane]=atomicLoad(&stats[lane]);}
 if(lane==0u){firstStepGroups[group.x*12u+9u]=group.x;firstStepGroups[group.x*12u+10u]=u32(u.orbitalDetail.w);
 firstStepGroups[group.x*12u+11u]=0x66737431u;}
}
`;
  const files = { 'source.wgsl': source, 'uniforms.bin': inputs['uniforms.bin'], 'relief.bin': inputs['canonical.bin'] };
  return { files, fixture: { schema: 1, kind: 'primary-first-step', count: 220640, groups: Math.ceil(220640 / 64),
    stride: 12, marker: 0x66737431, entryPoint: 'firstStepMain', phases: [0, 1, 2, 3, 4], pins,
    scope: 'Canonical first attempted/conservative step observation only; not new solver, query savings or FPS',
    rootSha256: sha(root), firstStepSha256: sha(first),
    files: Object.fromEntries(Object.entries(files).map(([n, b]) => [n, sha(b)])) } };
}

export function analyzeFirstStepWords(words, fixture, phase) {
  if (!(words instanceof Uint32Array) || words.length !== fixture.groups * 12) throw Error('First-step extent');
  const f = new Float32Array(words.buffer, words.byteOffset, words.length);
  const total = { rows: 0, beyondConservative: 0, beyondAttempted: 0, initialAccepted: 0,
    invalid: 0, conservativeRange: [Infinity, -Infinity], attemptedRange: [Infinity, -Infinity] };
  for (let group = 0; group < fixture.groups; group++) {
    const a = group * 12, expected = Math.min(64, fixture.count - group * 64);
    if (words[a + 9] !== group || words[a + 10] !== phase || words[a + 11] !== fixture.marker
        || words[a] !== expected || [...words.subarray(a + 1, a + 5)].some(n => n > expected)
        || words[a + 2] > words[a + 1] || words[a + 3] + words[a + 4] > expected
        || words[a + 1] > expected - words[a + 3] - words[a + 4]) throw Error('First-step completion/counters');
    total.rows += words[a]; total.beyondConservative += words[a + 1]; total.beyondAttempted += words[a + 2];
    total.initialAccepted += words[a + 3]; total.invalid += words[a + 4];
    if (expected > words[a + 3] + words[a + 4]) for (const [offset, target] of [[5, total.conservativeRange], [7, total.attemptedRange]]) {
      if (!(Number.isFinite(f[a + offset]) && Number.isFinite(f[a + offset + 1])
        && f[a + offset] >= 0 && f[a + offset + 1] >= f[a + offset])) throw Error('First-step finite ranges');
      target[0] = Math.min(target[0], f[a + offset]); target[1] = Math.max(target[1], f[a + offset + 1]);
    }
  }
  if (total.invalid || total.rows !== fixture.count) throw Error('First-step invalid rays');
  return total;
}

export function analyzeFirstStepReport(report, built) {
  if (!report?.ok || report.state !== 'complete' || !report.retired
      || ['errors', 'validationErrors', 'uncapturedErrors', 'deviceLosses'].some(k => !Array.isArray(report[k]) || report[k].length)
      || !Array.isArray(report.runs) || report.runs.length !== 7) throw Error('First-step report incomplete/errored');
  for (const [name, expected] of Object.entries(built.fixture.files)) {
    if (report.hashes?.[name] !== expected || report.fixture?.files?.[name] !== expected) throw Error('Independent fixture mismatch: ' + name);
  }
  for (const key of ['schema', 'kind', 'count', 'groups', 'stride', 'marker', 'entryPoint', 'rootSha256', 'firstStepSha256'])
    if (report.fixture[key] !== built.fixture[key]) throw Error('First-step fixture ABI/source mismatch');
  const results = [];
  for (const [index, run] of report.runs.entries()) {
    const phase = index < 5 ? index : 0, omit = index === 5;
    if (run.phase !== phase || run.omit !== omit || !Array.isArray(run.words)
        || run.words.some(n => !Number.isSafeInteger(n) || n < 0 || n > 0xffffffff)) throw Error('First-step run identity/words');
    const words = Uint32Array.from(run.words), uniform = Buffer.from(built.files['uniforms.bin']);
    uniform.writeFloatLE(phase, 107 * 4);
    if (run.outputSha256 !== sha(Buffer.from(words.buffer)) || run.uniformSha256 !== sha(uniform)) throw Error('First-step readback/uniform hash');
    if (omit) {
      if (run.words.length !== report.runs[0].words.length || run.words.slice(0, 12).some(n => n !== 0x7fc00000)
          || run.words.slice(12).some((n, i) => n !== report.runs[0].words[i + 12])) throw Error('First-step omission witness');
      let rejected = false;
      try { analyzeFirstStepWords(words, built.fixture, phase); } catch { rejected = true; }
      if (!rejected) throw Error('First-step omitted group accepted');
      results.push({ phase, omit, correctlyRejected: true });
    } else results.push({ phase, ...analyzeFirstStepWords(words, built.fixture, phase) });
  }
  if (report.runs[0].outputSha256 !== report.runs[6].outputSha256) throw Error('First-step recovery differs');
  return { schema: 1, adapter: report.adapter, uniquePhaseRows: built.fixture.count * 5, runs: results,
    decision: results.filter(r => !r.omit).every(r => r.beyondConservative === 0 && r.beyondAttempted === 0)
      ? 'PREFIX_ADDS_NO_FIRST_STEP_REACH' : 'ADDITIONAL_REACH_REQUIRES_QUALITY_AND_COST_GATES',
    scope: 'Observed initial step reach, not accepted next endpoints, root identity, query savings or FPS' };
}

export async function stagePrimaryFirstStep(input, output) {
  if (![input, output].every(v => v && path.isAbsolute(v)) || path.basename(path.dirname(output)) !== 'tests'
      || !/^primary-first-step-[a-z0-9-]+$/.test(path.basename(output))) throw Error('Absolute pinned inputs and NEW tests/primary-first-step-* path');
  const built = await buildPrimaryFirstStep(input);
  await mkdir(output);
  for (const [name, bytes] of Object.entries(built.files)) await writeFile(path.join(output, name), bytes, { flag: 'wx' });
  for (const [name, relative] of [['index.html', '../tests/primary-first-step-gpu.html'], ['runner.mjs', '../tests/helpers/primary-first-step-runner.mjs']]) {
    const bytes = await readFile(new URL(relative, import.meta.url));
    built.fixture.files[name] = sha(bytes); await writeFile(path.join(output, name), bytes, { flag: 'wx' });
  }
  await writeFile(path.join(output, 'fixture.json'), JSON.stringify(built.fixture), { flag: 'wx' });
  return built.fixture;
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  if (process.argv[2] === 'analyze') {
    const [input, raw, output] = process.argv.slice(3);
    if (![input, raw, output].every(p => p && path.isAbsolute(p))) throw Error('Absolute input/raw/new-output paths required');
    const analysis = analyzeFirstStepReport(JSON.parse(await readFile(raw, 'utf8')), await buildPrimaryFirstStep(input));
    await writeFile(output, JSON.stringify(analysis, null, 2) + '\n', { flag: 'wx' });
    console.log(JSON.stringify(analysis));
  } else console.log(JSON.stringify(await stagePrimaryFirstStep(...process.argv.slice(2))));
}
