import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { isDeepStrictEqual } from 'node:util';
import { buildConformingReliefGPUFixture } from './conforming-relief-gpu-fixture.mjs';
import { loadPlanetMeshFixtureField, hash } from './planet-mesh-seed-fixture.mjs';

const ROOT = resolve(import.meta.dirname, '..'), MARKER = 1234567;
const bytes = a => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
export async function buildConformingReliefFieldFixture(assetRoot) {
  const expected = await buildConformingReliefGPUFixture({ assetRoot });
  const input = await loadPlanetMeshFixtureField({ assetRoot });
  const context = { window: {} }; vm.createContext(context);
  for (const name of ['global-relief.js', 'ray-intersections.js', 'wgsl-module-selector.js'])
    vm.runInContext(await readFile(join(ROOT, 'shaders/webgpu', name), 'utf8'), context);
  const canonical = context.window.EngineShaderChunks.webgpuRay.createGlobalReliefWGSL();
  const shell = context.window.EngineWgslModuleSelector.functionRange(
    context.window.EngineShaderChunks.webgpuRay.createRayIntersectionsWGSL(), 'intersectGravityBodyShellRange').text;
  const shader = context.window.EngineWgslModuleSelector.selectStageModuleSource(`
struct ProbeFrame { cam:vec4f, body:vec4f, flags:vec4u }
@group(0) @binding(0) var<uniform> frame:ProbeFrame;
@group(0) @binding(1) var<storage,read> positions:array<vec4f>;
@group(0) @binding(2) var<storage,read_write> results:array<vec4f>;
fn uCamPos()->vec3f{return frame.cam.xyz;}
fn uBodyCenter()->vec3f{return frame.body.xyz;}
fn uGravityBodyRadius()->f32{return frame.cam.w;}
fn uCameraHeight()->f32{return frame.body.w;}
${shell}
${canonical}
@compute @workgroup_size(32) fn main(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=arrayLength(&positions)){return;}
 let pos=positions[id.x].xyz;
 let altitude=globalReliefRadialAltitude(pos);
 let ll=globalReliefLatLon(globalReliefDirection(pos));
 let parent=altitude-globalReliefSampleHeight(ll.x,ll.y);
 let sample=globalReliefPointSample(pos);
 let field=select(globalReliefField(pos),parent,frame.flags.x==1u);
 results[id.x*2u]=vec4f(field,altitude,sample);
 results[id.x*2u+1u]=vec4f(f32(id.x),${MARKER}.0,f32(frame.flags.x),1.0);
}`, 'main');
  const files = new Map(), references = [], cases = [];
  for (let k = 0; k < expected.meshes.length; k++) {
    const mesh = expected.meshes[k], spec = expected.fixture.cases[k], p = mesh.positions;
    const queries = [];
    for (let at = 0; at < p.length; at += 3) queries.push([p[at], p[at + 1], p[at + 2], 0]);
    for (let at = 0; at < mesh.indices.length; at += 48) {
      const ids = Array.from(mesh.indices.subarray(at, at + 3));
      queries.push([0, 1, 2].map(axis => Math.fround(ids.reduce((sum, id) => sum + p[id * 3 + axis] / 3, 0))).concat(0));
    }
    const reference = queries.map(q => {
      const world = ['x', 'y', 'z'].map((axis, i) => mesh.anchor[axis] + q[i]), r = Math.hypot(...world);
      const lat = Math.asin(world[1] / r) * 180 / Math.PI, lon = Math.atan2(world[0], world[2]) * 180 / Math.PI;
      return r - mesh.radius - input.relief.sampleHeight(lat, lon);
    });
    const frame = new Float32Array(12), bodyCenter = [0, 0, 0], renderOrigin = ['x', 'y', 'z'].map(axis => mesh.anchor[axis]);
    frame.set(['x', 'y', 'z'].map(axis => spec.camera.position[axis] - mesh.anchor[axis])); frame[3] = mesh.radius;
    frame.set(renderOrigin.map(n => -n), 4); frame[7] = Math.hypot(...Object.values(spec.camera.position)) - mesh.radius;
    const packet = input.relief.gpuPacket(mesh.radius, { bodyCenter, renderOrigin });
    const descriptor = (suffix, data) => {
      const file = spec.name + '-' + suffix + '.bin', value = bytes(data); files.set(file, value);
      return { file, bytes: value.length, sha256: hash(value) };
    };
    cases.push({ name: spec.name, count: queries.length, anchor: mesh.anchor, camera: spec.camera,
      generation: mesh.generation, positions: descriptor('positions', Float32Array.from(queries.flat())),
      frame: descriptor('frame', frame), relief: descriptor('relief', packet) });
    references.push(reference);
  }
  const fixture = { schema: 1, source: expected.fixture.source, shaderSha256: hash(shader), canonicalSha256: hash(canonical), cases,
    gates: { maximumFieldDifferenceMeters: .02, minimumOmittedPointFailures: 32 },
    scope: 'Current canonical field evaluated at joined local geometry; not ray roots, global coverage, material or FPS admission' };
  return { fixture, shader, files, references };
}

export function analyzeConformingReliefField(report, expected) {
  const finiteDense = (array, length) => Array.isArray(array) && array.length === length
    && Array.from({ length }, (_, i) => Object.getOwnPropertyDescriptor(array, String(i)))
      .every(d => d && Object.hasOwn(d, 'value') && typeof d.value === 'number' && Number.isFinite(d.value));
  if (report?.status !== 'GPU_COMPLETE' || report.phase !== 'disposed' || !Array.isArray(report.errors) || report.errors.length
    || report.fixtureSha256 !== hash(JSON.stringify(expected.fixture, null, 2)) || report.shaderSha256 !== hash(expected.shader)
    || !isDeepStrictEqual(report.source, expected.fixture.source) || report.cases?.length !== expected.fixture.cases.length) throw Error('Field GPU provenance/completion');
  const cases = expected.fixture.cases.map((spec, k) => {
    const row = report.cases[k], reference = expected.references[k];
    if (!finiteDense(reference, spec.count)) throw Error('Field CPU reference shape/finite');
    if (row.name !== spec.name || row.omittedNonfinite !== spec.count * 8 || !finiteDense(row.values, spec.count * 8)
      || !finiteDense(row.parentValues, spec.count * 8)) throw Error('Field GPU rows/omission');
    let failures = 0, omittedPointFailures = 0, maximumFieldDifferenceMeters = 0;
    for (const [mode, values] of [[0, row.values], [1, row.parentValues]]) for (let i = 0; i < spec.count; i++) {
      const r = values.slice(i * 8, i * 8 + 8);
      if (!r.every(Number.isFinite) || r[4] !== i || r[5] !== MARKER || r[6] !== mode || r[7] !== 1) throw Error('Field GPU producer marker');
      const error = Math.abs(r[0] - reference[i]);
      if (mode === 0) { maximumFieldDifferenceMeters = Math.max(maximumFieldDifferenceMeters, error); if (error > .02) failures++; }
      else if (error > .02) omittedPointFailures++;
    }
    return { name: spec.name, count: spec.count, failures, omittedPointFailures, maximumFieldDifferenceMeters,
      pass: failures === 0 && omittedPointFailures >= 32 };
  });
  return { status: cases.every(c => c.pass) ? 'PASS' : 'REJECT', cases, limitMeters: .02, scope: expected.fixture.scope };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [command, assetRoot, path] = process.argv.slice(2), expected = await buildConformingReliefFieldFixture(assetRoot);
  if (command === 'stage') {
    const destination = resolve(path);
    if (!destination.replaceAll('\\', '/').includes('/dist/tests/')) throw Error('Private existing server destination required');
    await mkdir(destination, { recursive: true });
    for (const [file, data] of expected.files) await writeFile(join(destination, file), data);
    await writeFile(join(destination, 'fixture.json'), JSON.stringify(expected.fixture, null, 2));
    await writeFile(join(destination, 'query.wgsl'), expected.shader);
    await writeFile(join(destination, 'index.html'), await readFile(join(ROOT, 'tests/conforming-relief-field-gpu.html')));
    console.log(JSON.stringify(expected.fixture));
  } else if (command === 'analyze') {
    const result = analyzeConformingReliefField(JSON.parse(await readFile(path, 'utf8')), expected);
    console.log(JSON.stringify(result, null, 2)); if (result.status !== 'PASS') process.exitCode = 1;
  } else throw Error('Expected stage|analyze assetRoot path');
}
