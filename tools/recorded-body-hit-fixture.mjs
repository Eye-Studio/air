import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { decodeAtmosphereWorkload } from './candidates/atmosphere-workload.mjs';
import { summarizeSolarLeafWorkload } from './candidates/solar-leaf-workload.mjs';
import { executeGpuBufferFixture, readExecutedGpuBufferFixture } from './gpu-fixture-execution.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const CAPTURE = 'e5cad61f1004bc78052405d35316d7f8c435c53460d0775205e79b3d53c49820';
const MARKER = 0x626f6479;
const member = (manifest, type, name) => {
  const field = manifest.layouts[type]?.members.find(item => item.name === name);
  if (!field || !Number.isSafeInteger(field.offset)) throw Error('Captured member ABI');
  return field.offset;
};

// Historical source and historical resource bytes stay together. Installing a
// current terrain module here would invalidate the recorded-hit oracle.
export async function createRecordedBodyFixture(captureFile, { omitTerrain = false } = {}) {
  if ((await stat(captureFile)).size > 128 * 1024 * 1024) throw Error('Capture storage budget');
  const stored = await readFile(captureFile);
  if (stored.length > 128 * 1024 * 1024) throw Error('Capture storage budget');
  const bytes = captureFile.endsWith('.gz') ? gunzipSync(stored, { maxOutputLength: 128 * 1024 * 1024 }) : stored;
  if (sha(bytes) !== CAPTURE) throw Error('Qualified historical capture identity required');
  const capture = await decodeAtmosphereWorkload(bytes);
  const { metadata, sections } = capture;
  const summary = summarizeSolarLeafWorkload({ ...sections, manifest: metadata.manifest });
  const manifest = metadata.manifest;
  const stride = manifest.bytesPerPixel;
  const leaf = member(manifest, 'SpecularCompactPixel', 'leaf');
  const hit = leaf + member(manifest, 'SpecularContinuationLeaf', 'hit');
  const ro = leaf + member(manifest, 'SpecularContinuationLeaf', 'ro');
  const rd = leaf + member(manifest, 'SpecularContinuationLeaf', 'rd');
  const t = hit + member(manifest, 'Hit', 't');
  const gravity = hit + member(manifest, 'Hit', 'isGravityBody');
  const scratch = new DataView(sections.scratch.buffer, sections.scratch.byteOffset, sections.scratch.byteLength);
  const indices = summary.categories.flatMap((category, index) => category === 'shadedSurface'
    && scratch.getFloat32(index * stride + gravity, true) > 0.5 ? [index] : []);
  if (stride !== 384 || indices.length !== 3418) throw Error('Captured body population changed');
  const rays = new Uint8Array(indices.length * 32);
  const expected = [];
  for (const [row, index] of indices.entries()) {
    const at = index * stride;
    rays.set(sections.scratch.subarray(at + ro, at + ro + 12), row * 32);
    rays.set(sections.scratch.subarray(at + t, at + t + 4), row * 32 + 12);
    rays.set(sections.scratch.subarray(at + rd, at + rd + 12), row * 32 + 16);
    expected.push(scratch.getUint32(at + t, true));
  }
  const context = { window: {} }; vm.createContext(context);
  vm.runInContext(await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8'), context);
  const original = new TextDecoder('utf-8', { fatal: true }).decode(sections.expand);
  if (/@group\(3\)/.test(original) || original.includes('recordedBody')) throw Error('Capture replay identifier collision');
  const entry = `
struct RecordedBodyRay { origin:vec4f, direction:vec4f }
struct RecordedBodyResult { hit:vec4f, identity:vec4u }
@group(3) @binding(0) var<storage,read> recordedBodyRays:array<RecordedBodyRay>;
@group(3) @binding(1) var<storage,read_write> recordedBodyResults:array<RecordedBodyResult>;
@compute @workgroup_size(32) fn recordedBodyMain(@builtin(global_invocation_id) id:vec3u) {
 if(id.x>=arrayLength(&recordedBodyRays)){return;}
 let ray=recordedBodyRays[id.x];
 let hit=intersectGravityBodyHit(ray.origin.xyz,ray.direction.xyz);
 recordedBodyResults[id.x]=RecordedBodyResult(vec4f(hit.t,hit.normal),
  vec4u(bitcast<u32>(ray.origin.w),bitcast<u32>(hit.isTerrain),id.x,${MARKER}u));
}`;
  const code = context.window.EngineWgslModuleSelector.selectStageModuleSource(original + entry, 'recordedBodyMain');
  for (const binding of [0, 16, 18]) if (!new RegExp('@group\\(0\\)\\s*@binding\\(' + binding + '\\)').test(code))
    throw Error('Missing original body resource ' + binding);
  const inputs = { 'uniforms.bin': sections.uniforms, 'relief.bin': sections.relief,
    'terrain.bin': omitTerrain ? new Uint8Array(sections.terrain.length) : sections.terrain, 'rays.bin': rays };
  const fixture = { schema: 1, entryPoint: 'recordedBodyMain', code,
    buffers: Object.keys(inputs).map(path => ({ id: path.slice(0, -4), path, kind: path === 'uniforms.bin' ? 'uniform' : 'storage' }))
      .concat({ id: 'output', size: indices.length * 32, kind: 'storage' }),
    groups: [[{ binding: 0, buffer: 'uniforms' }, { binding: 16, buffer: 'terrain' }, { binding: 18, buffer: 'relief' }], [], [],
      [{ binding: 0, buffer: 'rays' }, { binding: 1, buffer: 'output' }]],
    dispatch: [Math.ceil(indices.length / 32), 1, 1], output: 'output', outputBytes: indices.length * 32,
    completion: { strideWords: 8, offsetWords: 7, value: MARKER } };
  const reference = { schema: 1, captureSHA256: CAPTURE, sourceSHA256: sha(original), replaySHA256: sha(code),
    sourceFrame: metadata.frameSerial, count: indices.length, indices, expected, omitTerrain,
    inputSHA256: Object.fromEntries(Object.entries(inputs).map(([name, data]) => [name, sha(data)])),
    scope: 'Historical exact body-hit caller with local terrain masks; excludes other scene objects, full transport and FPS' };
  const files = { ...inputs, 'fixture.json': JSON.stringify(fixture), 'reference.json': JSON.stringify(reference, null, 2) + '\n' };
  return { fixture, reference, files };
}

export function analyzeRecordedBodyWords(words, reference) {
  if (!Number.isSafeInteger(reference?.count) || reference.count < 1 || reference.count > 65536
    || !Array.isArray(reference.expected) || reference.expected.length !== reference.count
    || !Array.isArray(reference.indices) || reference.indices.length !== reference.count
    || typeof reference.omitTerrain !== 'boolean'
    || !Array.isArray(words) || words.length !== reference.count * 8
    || [...words, ...reference.expected].some(word => !Number.isSafeInteger(word) || word < 0 || word > 0xffffffff))
    throw Error('Body output extent/word identity');
  let invalid = 0, rootDifferences = 0, maxRootError = 0, terrainHits = 0;
  const counterexamples = [], scratch = new DataView(new ArrayBuffer(4));
  const float = word => { scratch.setUint32(0, word, true); return scratch.getFloat32(0, true); };
  if (reference.expected.some(word => !(float(word) > 0) || !Number.isFinite(float(word))))
    throw Error('Positive finite recorded roots required');
  for (let row = 0; row < reference.count; row++) {
    const at = row * 8;
    if (words[at + 7] !== MARKER || words[at + 6] !== row || words[at + 4] !== reference.expected[row]
      || words.slice(at, at + 4).some(word => !Number.isFinite(float(word))) || ![0, 1].includes(float(words[at + 5]))) invalid++;
    if (float(words[at + 5]) > 0.5) terrainHits++;
    if (words[at] !== reference.expected[row]) {
      rootDifferences++;
      const error = Math.abs(float(words[at]) - float(reference.expected[row]));
      maxRootError = Math.max(maxRootError, error);
      if (counterexamples.length < 8) counterexamples.push({ row, record: reference.indices[row], expected: float(reference.expected[row]), actual: float(words[at]), error });
    }
  }
  return { count: reference.count, invalid, rootDifferences, maxRootError, terrainHits, counterexamples,
    recordedRootsMatch: invalid === 0 && rootDifferences === 0,
    status: !reference.omitTerrain && invalid === 0 && rootDifferences === 0 ? 'PASS' : 'FAIL',
    omissionDetected: null,
    scope: reference.scope };
}

export function analyzeRecordedBodyReport(report, reference) {
  if (report.schema !== 1 || report.status !== 'PASS' || report.completionRecords !== reference.count
    || !Array.isArray(report.errors) || report.errors.length || !Array.isArray(report.words))
    throw Error('Native body fixture completion/errors invalid');
  return analyzeRecordedBodyWords(report.words, reference);
}

export function compareRecordedBodyArms(positive, omitted, reference) {
  const a = analyzeRecordedBodyReport(positive, { ...reference, omitTerrain: false });
  const b = analyzeRecordedBodyReport(omitted, { ...reference, omitTerrain: true });
  if (a.invalid || b.invalid) throw Error('Invalid paired body outputs');
  let changedRoots = 0;
  for (let row = 0; row < reference.count; row++)
    if (positive.words[row * 8] !== omitted.words[row * 8]) changedRoots++;
  return { count: reference.count, changedRoots, omissionDetected: changedRoots > 0,
    positiveRecordedDifferences: a.rootDifferences, omittedRecordedDifferences: b.rootDifferences,
    scope: 'Same-source body helper, complete versus zero local-terrain resource; no FPS or full-caller parity' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [mode, capture, directory, executor, control, ...extra] = process.argv.slice(2);
  if (!['stage', 'run', 'verify'].includes(mode) || !capture || !directory || extra.length
    || mode !== 'stage' && !executor || control !== undefined && control !== 'omit-terrain') throw Error('Expected stage/run/verify capture directory [absolute-executor/report-path] [omit-terrain]');
  const built = await createRecordedBodyFixture(resolve(capture), { omitTerrain: control === 'omit-terrain' });
  const out = resolve(directory);
  if (mode !== 'verify') {
    await mkdir(out);
    for (const [name, bytes] of Object.entries(built.files)) await writeFile(join(out, name), bytes, { flag: 'wx' });
  }
  if (mode !== 'stage') {
    const path = mode === 'verify' ? resolve(executor) : await executeGpuBufferFixture(out, executor, built.files);
    const report = await readExecutedGpuBufferFixture(out, path, built.files);
    const analysis = analyzeRecordedBodyReport(report, built.reference);
    if (mode !== 'verify') await writeFile(join(out, 'analysis.json'), JSON.stringify({ ...analysis, report: path }, null, 2));
    console.log(JSON.stringify(analysis));
    if (analysis.status !== 'PASS') process.exitCode = 1;
  } else console.log(JSON.stringify({ directory: out, count: built.reference.count, scope: built.reference.scope }));
}
