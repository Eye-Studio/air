import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { readPrimarySourcePacket, inspectPrimaryRelief } from './primary-source-packet.mjs';
import { qualifyPrimaryPointDepths } from './qualify-primary-point-depths.mjs';
import { createPointRootQualificationShader } from './point-root-qualification-fixture.mjs';
import { createPointRootQualifier } from '../engine/terrain/point-root-qualification.mjs';
import { createBracketedReliefRefinementWGSL } from '../shaders/webgpu/bracketed-relief-refinement.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const vector = a => ({ x: a[0], y: a[1], z: a[2] });
const normalized = a => { const n = Math.hypot(...a); return a.map(v => v / n); };
const MARKER = new Uint32Array(new Float32Array([1234567]).buffer)[0];
function definition(source, name) {
  const start = source.indexOf('fn ' + name + '('), open = source.indexOf('{', start);
  if (start < 0 || open < start) throw Error('Primary root function missing: ' + name);
  let depth = 1, end = open + 1;
  while (depth && end < source.length) { if (source[end] === '{') depth++; if (source[end] === '}') depth--; end++; }
  if (depth) throw Error('Primary root unbalanced source'); return source.slice(start, end);
}
export async function createPrimaryPointRootShader({ omitField = false, refinement = 'bisect' } = {}) {
  if (!['bisect', 'secant'].includes(refinement)) throw Error('Primary root refinement method');
  const context = { window: {} };
  vm.runInNewContext(await readFile(join(ROOT, 'shaders/webgpu/ray-pro-gbuffer.js'), 'utf8'), context);
  const camera = definition(context.window.EngineShaderChunks.webgpuRay.createRayProGBufferCommonWGSL(), 'proCameraRay');
  let source = await createPointRootQualificationShader();
  const shell = source.indexOf('fn intersectGravityBodyShellRange(');
  if (shell < 0) throw Error('Primary root shell seam');
  source = `@group(0) @binding(2) var<uniform> settings: array<vec4f,31>;
fn uGravityBodyRadius()->f32{return settings[22].y;}
fn uCameraHeight()->f32{return settings[14].w;}
fn uCamPos()->vec3f{return settings[1].xyz;}
fn uBodyCenter()->vec3f{return settings[14].xyz;}
fn uResolution()->vec2f{return settings[0].xy;}
fn uFov()->f32{return settings[1].w;}
fn uCamForward()->vec3f{return normalize(settings[18].xyz);}
fn uCamRight()->vec3f{return normalize(settings[19].xyz);}
fn uCamUp()->vec3f{return normalize(settings[20].xyz);}
fn uAperture()->f32{return settings[2].z;}
fn uFocusDist()->f32{return settings[2].w;}
${camera}
` + source.slice(shell);
  const before = 'let q=queries[id.x];let rd=q.direction.xyz;';
  if (source.split(before).length !== 2) throw Error('Primary root ray seam');
  source = source.replace(before, `let q=queries[id.x];
let frag=q.direction.xy+vec2f(.5);
let baseUv=(frag-.5*uResolution())/uResolution().y;
let rd=proCameraRay(vec2f(baseUv.x,-baseUv.y),vec2f(0.),0.);`)
    .replaceAll('id.x*3u', 'id.x*4u');
  const end = source.lastIndexOf('}');
  source = source.slice(0, end) + 'results[id.x*4u+3u]=vec4f(rd,length(rd));\n' + source.slice(end);
  if (refinement === 'secant') {
    const begin = source.indexOf('var a=q.interval.y;var b=q.interval.z;');
    const finish = source.indexOf('let t=(a+b)*.5;', begin);
    if (begin < 0 || finish < begin) throw Error('Primary root refinement seam');
    source = source.slice(0, begin) + 'let t=refineBracketedReliefRoot(vec3f(0.),rd,vec2f(q.interval.y,q.interval.z)).x;'
      + source.slice(finish + 'let t=(a+b)*.5;'.length) + createBracketedReliefRefinementWGSL();
  }
  if (omitField) {
    const field = definition(source, 'globalReliefField');
    source = source.replace(field, 'fn globalReliefField(pos:vec3f)->f32{return 0.;}');
  }
  return source;
}
export async function buildPrimaryPointRootFixture(packet, seed, canonical, { omitField = false, refinement = 'bisect' } = {}) {
  const hypothesis = qualifyPrimaryPointDepths(packet, seed, canonical);
  const { logical } = inspectPrimaryRelief(packet);
  if (hypothesis.qualified !== hypothesis.comparison.samples || packet.metadata.view.uniforms.slice(4, 7).some(v => v !== 0))
    throw Error('Primary GPU fixture requires all point-core rays and zero camera origin');
  const queries = new Float32Array(hypothesis.witnesses.flatMap(row => [row.x, row.y, 0, 0,
    row.seed, Math.max(.01, Math.min(row.seed, row.canonical) - 4), Math.max(row.seed, row.canonical) + 4,
    Math.max(row.seed, row.canonical) + 4]));
  const code = await createPrimaryPointRootShader({ omitField, refinement });
  const bytes = { queries: new Uint8Array(queries.buffer), uniform: packet.resources.uniform, relief: new Uint8Array(logical.buffer) };
  const count = hypothesis.witnesses.length, outputBytes = count * 64;
  const fixture = { schema: 1, code, entryPoint: 'main',
    buffers: [{ id: 'queries', path: 'queries.bin', kind: 'storage' }, { id: 'result', size: outputBytes, kind: 'storage' },
      { id: 'uniform', path: 'uniform.bin', kind: 'uniform' }, { id: 'relief', path: 'relief.bin', kind: 'storage' }],
    groups: [[{ binding: 0, buffer: 'queries' }, { binding: 1, buffer: 'result' },
      { binding: 2, buffer: 'uniform' }, { binding: 18, buffer: 'relief' }]],
    dispatch: [Math.ceil(count / 32), 1, 1], output: 'result', outputBytes,
    completion: { strideWords: 16, offsetWords: 8, value: MARKER } };
  return { fixture, bytes, hypothesis, receipt: { sourceSha256: packet.sha256, logicalSha256: hash(bytes.relief),
    codeSha256: hash(code), omitField, refinement, count, inputs: Object.fromEntries(Object.entries(bytes).map(([key, value]) => [key, hash(value)])) } };
}
export function analyzePrimaryPointRootGpu(report, packet, built) {
  if (report?.status !== 'PASS' || report.schema !== 1 || report.errors?.length !== 0
    || report.words?.length !== built.receipt.count * 16 || report.completionRecords !== built.receipt.count
    || !report.words.every(word => Number.isInteger(word) && word >= 0 && word <= 0xffffffff)) throw Error('Primary root GPU completion');
  const words = new Uint32Array(report.words), floats = new Float32Array(words.buffer);
  const { logical: p } = inspectPrimaryRelief(packet), d = p[15], u = packet.metadata.view.uniforms;
  const fieldFrame = p.slice(d + 4, d + 36), samples = p.slice(p[d + 2], p[d + 2] + fieldFrame[7] * fieldFrame[11]);
  const qualifier = createPointRootQualifier({ frame: fieldFrame, samples, radius: u[89],
    camera: { position: vector(u.slice(4, 7)), up: vector(normalized(u.slice(4, 7).map((v, i) => v - u[56 + i]))), height: u[59] } });
  const witnesses = [], errors = [];
  for (let i = 0; i < built.receipt.count; i++) {
    const f = floats.subarray(i * 16, (i + 1) * 16), row = built.hypothesis.witnesses[i];
    if (words[i * 16 + 8] !== MARKER || f[9] !== i || f[10] !== row.seed || !Array.from(f).every(Number.isFinite)
      || Math.abs(f[15] - 1) > 1e-5 || !(f[4] > 0 && f[5] < 0)) { errors.push('Marker/finite/direction/bracket row ' + i); continue; }
    const ray = { origin: vector(u.slice(4, 7)), direction: vector(Array.from(f.subarray(12, 15))) };
    const query = new Float32Array(built.bytes.queries.buffer, built.bytes.queries.byteOffset + i * 32, 8);
    if (!(f[0] >= .01 && f[0] <= query[7] && f[6] >= query[5] && f[6] <= query[6])) {
      errors.push('Canonical/refined distance outside query row ' + i); continue;
    }
    const reference = qualifier.inspect({ ...ray, tRange: [.01, query[7]], bracket: [query[5], query[6]] });
    if (reference.status !== 'continuous-model-candidate') { errors.push('GPU-direction model row ' + i); continue; }
    witnesses.push({ x: row.x, y: row.y, seed: row.seed, canonicalCaptured: row.canonical,
      canonicalReplayed: f[0], seedField: f[1], refined: f[6], refinedField: f[7], reference: reference.distance,
      seedError: row.seed - reference.distance, canonicalError: f[0] - reference.distance,
      refinedError: f[6] - reference.distance, canonicalReplayDifference: f[0] - row.canonical, direction: ray.direction });
  }
  const maximum = key => witnesses.length ? Math.max(...witnesses.map(row => Math.abs(row[key]))) : null;
  return { scope: 'Actual GPU field/root diagnostic with production camera formula; no full-scene nearest/quality/performance acceptance',
    ok: errors.length === 0 && witnesses.length === built.receipt.count, errors, count: witnesses.length,
    maximumSeedErrorMeters: maximum('seedError'), maximumCanonicalErrorMeters: maximum('canonicalError'),
    maximumRefinedErrorMeters: maximum('refinedError'), maximumCanonicalReplayDifferenceMeters: maximum('canonicalReplayDifference'), witnesses };
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [command, directory, ...extra] = process.argv.slice(2);
  const packet = readPrimarySourcePacket(gunzipSync(await readFile(join(ROOT, 'docs/evidence/primary-source-capture-2026-11-03/source-34.airprimary.gz'))));
  const frames = await Promise.all(['on', 'off'].map(async mode => JSON.parse(await readFile(join(ROOT, 'docs/evidence/primary-hit-grid-2026-11-03/' + mode + '-4000.json'), 'utf8'))));
  const built = await buildPrimaryPointRootFixture(packet, ...frames, { omitField: command === 'generate-omitted' || command === 'verify-omitted',
    refinement: extra.includes('--secant') ? 'secant' : 'bisect' });
  if (command === 'generate' || command === 'generate-omitted') {
    await mkdir(directory, { recursive: true });
    for (const [name, bytes] of Object.entries(built.bytes)) await writeFile(join(directory, name + '.bin'), bytes);
    await writeFile(join(directory, 'fixture.json'), JSON.stringify(built.fixture));
    await writeFile(join(directory, 'receipt.json'), JSON.stringify(built.receipt, null, 2));
    console.log(JSON.stringify(built.receipt));
  } else if (command === 'verify' || command === 'verify-omitted') {
    const actualFixture = await readFile(join(directory, 'fixture.json'), 'utf8');
    if (hash(actualFixture) !== hash(JSON.stringify(built.fixture))) throw Error('Executed primary root fixture identity');
    for (const [name, bytes] of Object.entries(built.bytes)) if (hash(await readFile(join(directory, name + '.bin'))) !== hash(bytes)) throw Error('Executed primary root input identity');
    const result = analyzePrimaryPointRootGpu(JSON.parse(await readFile(extra[0], 'utf8')), packet, built);
    await writeFile(join(directory, 'analysis.json'), JSON.stringify(result, null, 2));
    const { witnesses, ...summary } = result; console.log(JSON.stringify(summary));
    if (command === 'verify-omitted' ? result.ok : !result.ok) process.exitCode = 1;
  } else throw Error('Expected generate/verify/generate-omitted/verify-omitted directory [report]');
}
