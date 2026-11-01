import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { isDeepStrictEqual } from 'node:util';
import { inspectCapturedSphericalPrefix } from './diagnose-captured-spherical-prefix.mjs';
import { buildCapturedPointRootFixture } from './captured-point-root-fixture.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const hash = data => createHash('sha256').update(data).digest('hex');

/** Measures actual outward Sun-component margins; never skips a query. */
export async function buildCapturedSunComponentFixture(compressed) {
  const previous = await buildCapturedPointRootFixture(compressed);
  const captured = inspectCapturedSphericalPrefix(new Uint8Array(gunzipSync(compressed,
    { maxOutputLength: 128 * 1024 * 1024 })), { collectQueries: true });
  const context = { window: {} }; vm.createContext(context);
  vm.runInContext(await readFile(join(ROOT, 'shaders/webgpu/wgsl-module-selector.js'), 'utf8'), context);
  const { functionRange, selectStageModuleSource } = context.window.EngineWgslModuleSelector;
  const range = functionRange(previous.code, 'main');
  const attributes = '@compute @workgroup_size(32) ';
  const beforeEntry = previous.code.slice(0, range.start);
  if (!beforeEntry.endsWith(attributes)) throw Error('Captured entry attributes drift');
  let prefix = beforeEntry.slice(0, -attributes.length) + previous.code.slice(range.end);
  prefix = prefix.replace('struct Query{origin:vec4f,direction:vec4f,interval:vec4f}',
    'struct Query{origin:vec4f,direction:vec4f,interval:vec4f,normal:vec4f}');
  if (!prefix.includes('normal:vec4f}')) throw Error('Captured query ABI drift');
  const uniforms = new Float32Array(captured.sections.uniforms.buffer);
  if (!(uniforms[43] > .001 && uniforms[44] > .5 && uniforms[46] > .5)) throw Error('Captured atmospheric Sun caller inactive');
  const sun = Array.from(uniforms.subarray(40, 43), v => v.toExponential(17)).join(',');
  const entry = `
@compute @workgroup_size(32) fn main(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=arrayLength(&queries)){return;}
 let q=queries[id.x];let rd=normalize(vec3f(${sun}));
 let position=q.origin.xyz+q.direction.xyz*q.interval.x;
 let ro=position+normalize(position-uBodyCenter())*2.0;
 results[id.x*3u]=vec4f(-2.,0.,0.,0.);
 results[id.x*3u+1u]=vec4f(0.);
 results[id.x*3u+2u]=vec4f(1234567.,f32(id.x),q.interval.x,length(rd));
 if(!(dot(q.normal.xyz,rd)>0.0001)){return;}
 let root=intersectGlobalReliefDistance(ro,rd,.01,1.e12);
 let d=u32(globalRelief[15]);let frame=globalReliefPointFrame();
 let direction=globalReliefDirection(ro);let ll=globalReliefLatLon(direction);
 let altitude=globalReliefRadialAltitude(ro);
 let parentField=altitude-globalReliefSampleHeight(ll.x,ll.y);
 let point=globalReliefPointSample(ro);
 let cosine=cos(abs(atan2(frame.projection.x,frame.projection.y))+frame.grid.y/abs(frame.grid.w));
 let pointSlope=length(frame.gradient.xy*abs(frame.grid.zw)/vec2f(cosine,1.))/(uGravityBodyRadius()+globalRelief[4]);
 let parentSlope=sqrt(max(0.,globalRelief[d+3u]*globalRelief[d+3u]-1.));
 let outward=dot(direction,rd);let tangent=sqrt(max(0.,1.-outward*outward));
 results[id.x*3u]=vec4f(root,parentField,altitude-point.x,outward);
 results[id.x*3u+1u]=vec4f(outward-parentSlope*tangent,pointSlope,point.y,altitude);
}`;
  // The previous entry did not need this public sample wrapper; restore its
  // exact captured definition rather than implementing a second sampler.
  const solar = new TextDecoder().decode(captured.sections.solar);
  for (const name of ['globalReliefPointSample']) {
    if (!prefix.includes('fn ' + name + '(')) prefix += '\n' + functionRange(solar, name).text + '\n';
  }
  const code = selectStageModuleSource(prefix + entry, 'main');
  const queryValues = new Float32Array(captured.witnesses.length * 16);
  const scratch = new DataView(captured.sections.scratch.buffer), layouts = captured.manifest.layouts;
  const offset = (type, name) => layouts[type].members.find(m => m.name === name).offset;
  const normalOffset = offset('SpecularCompactPixel', 'leaf') + offset('SpecularContinuationLeaf', 'hit') + offset('Hit', 'normal');
  for (let i = 0; i < captured.witnesses.length; i++) {
    queryValues.set(captured.queries.subarray(i * 12, i * 12 + 12), i * 16);
    const at = captured.witnesses[i].index * layouts.SpecularCompactPixel.stride + normalOffset;
    for (let k = 0; k < 3; k++) queryValues[i * 16 + 12 + k] = scratch.getFloat32(at + k * 4, true);
  }
  const buffers = { ...previous.buffers, rays: new Uint8Array(queryValues.buffer) };
  const descriptor = (name, bytes) => ({ file: 'sun-' + name + '.bin', bytes: bytes.byteLength, sha256: hash(bytes) });
  const fixture = { schema: 1, source: { ...previous.fixture.source, caller: 'biased gravity-surface Sun',
      scope: 'Actual captured Sun origins/directions/incidence; component margins only, no MISS shortcut or speed claim' },
    shaderSha256: hash(code), cases: [{ name: 'captured-sun-components', count: captured.witnesses.length,
      indices: captured.witnesses.map(w => w.index), seeds: captured.witnesses.map(w => w.seed),
      ...Object.fromEntries(Object.entries(buffers).map(([name, data]) => [name, descriptor(name, data)])) }] };
  return { fixture, buffers, code };
}

export function analyzeSunComponents(report, fixture) {
  const spec = fixture.cases[0], row = report?.cases?.[0];
  if (report?.schema !== 1 || report.status !== 'GPU_COMPLETE' || report.phase !== 'complete'
      || !Array.isArray(report.errors) || report.errors.length || report.cases.length !== 1
      || report.shaderSha256 !== fixture.shaderSha256 || report.fixtureSha256 !== hash(JSON.stringify(fixture, null, 2))
      || !isDeepStrictEqual(report.source, fixture.source) || row?.name !== spec.name || row.count !== spec.count
      || row.omittedWords !== spec.count * 12 || row.values?.length !== spec.count * 12 || !row.values.every(Number.isFinite)) {
    throw Error('Sun component GPU provenance/completion');
  }
  let active = 0, misses = 0, pointCore = 0, positiveComponents = 0, positiveMargins = 0;
  let minimumParentMargin = Infinity, minimumPointMargin = Infinity, minimumParentField = Infinity, minimumPointField = Infinity;
  for (let i = 0; i < spec.count; i++) {
    const v = row.values, at = i * 12;
    if (v[at + 8] !== 1234567 || v[at + 9] !== i || v[at + 10] !== spec.seeds[i] || Math.abs(v[at + 11] - 1) > 1e-6) {
      throw Error('Sun component query marker');
    }
    if (v[at] === -2) continue;
    active++; if (v[at] === -1) misses++; if (v[at + 6] === 1) pointCore++;
    const pointMargin = v[at + 3] - v[at + 5] * Math.sqrt(Math.max(0, 1 - v[at + 3] ** 2));
    minimumParentMargin = Math.min(minimumParentMargin, v[at + 4]);
    minimumPointMargin = Math.min(minimumPointMargin, pointMargin);
    minimumParentField = Math.min(minimumParentField, v[at + 1]);
    minimumPointField = Math.min(minimumPointField, v[at + 2]);
    if (v[at + 1] > 1 && v[at + 2] > 1) positiveComponents++;
    if (v[at + 4] > .002 && pointMargin > .002) positiveMargins++;
  }
  return { status: 'OBSERVED', rays: spec.count, active, misses, pointCore, positiveComponents, positiveMargins,
    minimumParentMargin: active ? minimumParentMargin : null, minimumPointMargin: active ? minimumPointMargin : null,
    minimumParentField: active ? minimumParentField : null, minimumPointField: active ? minimumPointField : null,
    runtimeAdmission: false, limitation: 'Initial component margins only, not whole weighted-domain/GPU-rounding/growing-tolerance proof or query elision' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [command, capture, directory, rawReport] = process.argv.slice(2);
  const built = await buildCapturedSunComponentFixture(await readFile(capture));
  if (command === 'stage' && directory) {
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, 'fixture.json'), JSON.stringify(built.fixture, null, 2));
    await writeFile(join(directory, 'root.wgsl'), built.code);
    await writeFile(join(directory, 'index.html'), await readFile(join(ROOT, 'tests/point-root-qualification-gpu.html')));
    for (const [name, bytes] of Object.entries(built.buffers)) await writeFile(join(directory, built.fixture.cases[0][name].file), bytes);
    console.log(JSON.stringify({ count: built.fixture.cases[0].count, shaderSha256: built.fixture.shaderSha256 }));
  } else if (command === 'analyze' && directory && rawReport) {
    const executed = JSON.parse(await readFile(directory, 'utf8'));
    if (!isDeepStrictEqual(executed, built.fixture)) throw Error('Sun executed fixture drift');
    console.log(JSON.stringify(analyzeSunComponents(JSON.parse(await readFile(rawReport, 'utf8')), built.fixture), null, 2));
  } else throw Error('Usage: captured-sun-component-fixture.mjs stage <capture.gz> <directory> | analyze <capture.gz> <fixture.json> <report.json>');
}
