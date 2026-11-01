import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import vm from 'node:vm';
import { inspectCapturedSphericalPrefix } from './diagnose-captured-spherical-prefix.mjs';
import { createPointRootQualificationShader } from './point-root-qualification-fixture.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const hash = data => createHash('sha256').update(data).digest('hex');

export async function buildCapturedPointRootFixture(compressed) {
  const bytes = new Uint8Array(gunzipSync(compressed, { maxOutputLength: 128 * 1024 * 1024 }));
  const { report, queries, witnesses, sections } = inspectCapturedSphericalPrefix(bytes, { collectQueries: true });
  const assembled = await createPointRootQualificationShader({ origins: true });
  const context = { window: {} }; vm.createContext(context);
  vm.runInContext(await readFile(join(ROOT, 'shaders/webgpu/wgsl-module-selector.js'), 'utf8'), context);
  const { functionRange, selectStageModuleSource } = context.window.EngineWgslModuleSelector;
  const code = selectStageModuleSource(assembled, 'main');
  const captured = new TextDecoder().decode(sections.solar);
  const exempt = new Set(['main', 'uGravityBodyRadius', 'uCameraHeight', 'uCamPos', 'uBodyCenter']);
  let pinnedFunctions = 0;
  for (const [, name] of code.matchAll(/\bfn\s+(\w+)\(/g)) {
    if (exempt.has(name)) continue;
    if (functionRange(code, name)?.text !== functionRange(captured, name)?.text) {
      throw Error('Canonical captured function drift: ' + name);
    }
    pinnedFunctions++;
  }
  const uniforms = new Float32Array(sections.uniforms.buffer);
  const settings = new Float32Array([uniforms[56], uniforms[57], uniforms[58], uniforms[59]]);
  if (uniforms[89] !== 6371000 || uniforms[4] !== 0 || uniforms[5] !== 0 || uniforms[6] !== 0) {
    throw Error('Captured diagnostic camera helper contract');
  }
  const buffers = { rays: new Uint8Array(queries.buffer), settings: new Uint8Array(settings.buffer), packet: sections.relief };
  const descriptor = (name, data) => ({ file: 'captured-' + name + '.bin', bytes: data.byteLength, sha256: hash(data) });
  const spec = { name: 'captured-expand-frame75', count: witnesses.length, witnesses,
    ...Object.fromEntries(Object.entries(buffers).map(([name, data]) => [name, descriptor(name, data)])) };
  const fixture = { schema: 1, source: { captureSha256: report.captureSha256, frameSerial: report.frameSerial,
      pinnedFunctions, scope: 'Actual captured Expand rays and canonical global field component; excludes local patch masking/nearest competition and final scene radiance' },
    shaderSha256: hash(code), cases: [spec] };
  return { report, fixture, buffers, code };
}

export function analyzeCapturedPointRootReport(report, fixture) {
  const spec = fixture.cases[0], row = report?.cases?.[0];
  if (report?.status !== 'GPU_COMPLETE' || report.phase !== 'complete' || report.schema !== 1
      || !Array.isArray(report.errors) || report.errors.length || report.cases.length !== 1
      || report.shaderSha256 !== fixture.shaderSha256 || report.fixtureSha256 !== hash(JSON.stringify(fixture, null, 2))
      || !Number.isFinite(report.pipelineCreationMs) || report.pipelineCreationMs <= 0
      || !isDeepStrictEqual(report.source, fixture.source) || row?.name !== spec.name || row.count !== spec.count
      || row.omittedWords !== spec.count * 12 || row.values?.length !== spec.count * 12
      || !row.values.every(Number.isFinite)) throw Error('Captured GPU report identity/completion');
  let qualified = 0, signFailures = 0, canonicalMisses = 0, maximumCpuGpuDistanceDifferenceMeters = 0;
  let maximumCanonicalToRefinedDifferenceMeters = 0;
  const worstCanonicalDifferences = [];
  for (let i = 0; i < spec.count; i++) {
    const at = i * 12, v = row.values, w = spec.witnesses[i];
    if (v[at + 8] !== 1234567 || v[at + 9] !== i || v[at + 10] !== w.seed
        || Math.abs(v[at + 11] - Math.hypot(w.direction.x, w.direction.y, w.direction.z)) > 1e-6) {
      throw Error('Captured GPU query marker/identity');
    }
    if (v[at + 6] < w.bracket[0] || v[at + 6] > w.bracket[1]) throw Error('Captured GPU refinement outside submitted bracket');
    if (w.status !== 'continuous-model-candidate') continue;
    qualified++;
    if (!(v[at + 4] > 0 && v[at + 5] < 0)) signFailures++;
    if (!(v[at] >= Math.fround(.01) && v[at] <= w.bracket[1])) canonicalMisses++;
    maximumCpuGpuDistanceDifferenceMeters = Math.max(maximumCpuGpuDistanceDifferenceMeters, Math.abs(v[at + 6] - w.refinedDistance));
    maximumCanonicalToRefinedDifferenceMeters = Math.max(maximumCanonicalToRefinedDifferenceMeters, Math.abs(v[at] - v[at + 6]));
    worstCanonicalDifferences.push({ index: w.index, canonicalDistance: v[at], refinedDistance: v[at + 6],
      capturedHitDistance: w.seed, deltaMeters: v[at] - v[at + 6] });
  }
  worstCanonicalDifferences.sort((a, b) => Math.abs(b.deltaMeters) - Math.abs(a.deltaMeters));
  return { status: 'OBSERVED', rays: spec.count, qualified, signFailures, canonicalMisses,
    maximumCpuGpuDistanceDifferenceMeters, maximumCanonicalToRefinedDifferenceMeters,
    worstCanonicalDifferences: worstCanonicalDifferences.slice(0, 5),
    runtimeAdmission: false, limitation: 'Global field component diagnostics, NOT whole-body equivalence, normal/image acceptance or GPU speedup' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [command, input, output, capture] = process.argv.slice(2);
  if (command === 'stage' && input && output) {
    const built = await buildCapturedPointRootFixture(await readFile(input));
    await mkdir(output, { recursive: true });
    await writeFile(join(output, 'fixture.json'), JSON.stringify(built.fixture, null, 2));
    await writeFile(join(output, 'cpu-report.json'), JSON.stringify(built.report, null, 2));
    await writeFile(join(output, 'root.wgsl'), built.code);
    await writeFile(join(output, 'index.html'), await readFile(join(ROOT, 'tests/point-root-qualification-gpu.html')));
    for (const [name, data] of Object.entries(built.buffers)) await writeFile(join(output, built.fixture.cases[0][name].file), data);
    console.log(JSON.stringify({ rays: built.fixture.cases[0].count, source: built.fixture.source, shaderSha256: built.fixture.shaderSha256 }, null, 2));
  } else if (command === 'analyze' && input && output && capture) {
    const built = await buildCapturedPointRootFixture(await readFile(capture));
    const executed = JSON.parse(await readFile(output, 'utf8'));
    if (!isDeepStrictEqual(executed, built.fixture)) throw Error('Executed captured fixture differs from authenticated rebuild');
    console.log(JSON.stringify(analyzeCapturedPointRootReport(JSON.parse(await readFile(input, 'utf8')), built.fixture), null, 2));
  } else throw Error('Usage: captured-point-root-fixture.mjs stage <capture.gz> <directory> | analyze <report.json> <fixture.json> <capture.gz>');
}
