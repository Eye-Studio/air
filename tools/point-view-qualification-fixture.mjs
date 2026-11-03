import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { readPrimarySourcePacket, inspectPrimaryRelief } from './primary-source-packet.mjs';
import { createPointViewQualifier, planPointViewQualification } from '../engine/terrain/point-view-qualification.mjs';
import { createPrimaryPointRootShader, buildPrimaryPointRootFixture, analyzePrimaryPointRootGpu } from './primary-point-root-gpu.mjs';
import { createPointViewRootWGSL } from '../shaders/webgpu/point-view-root.mjs';

const ROOT = resolve(import.meta.dirname, '..'), MARKER = 0x76776531;
const hash = data => createHash('sha256').update(data).digest('hex');
function outwardF32(value, upward) {
  const data = new DataView(new ArrayBuffer(4)); let f = Math.fround(value);
  if (upward ? f < value : f > value) {
    if (f === 0) f = upward ? 2 ** -149 : -(2 ** -149);
    else {
      data.setFloat32(0, f); const bits = data.getUint32(0);
      data.setUint32(0, bits + ((f > 0) === upward ? 1 : -1)); f = data.getFloat32(0);
    }
  }
  if (!Number.isFinite(f)) throw Error('Point view f32 bound overflow'); return f;
}
const literal = n => Number.isInteger(n) ? n + '.0' : String(n);
export async function buildPointViewQualificationFixture({ omitLeaf = false, coveragePhases = [0] } = {}) {
  const raw = gunzipSync(await readFile(join(ROOT, 'docs/evidence/primary-source-capture-2026-11-03/source-34.airprimary.gz')));
  const packet = readPrimarySourcePacket(raw), { logical: p } = inspectPrimaryRelief(packet);
  const d = p[15], u = packet.metadata.view.uniforms, frame = p.slice(d + 4, d + 36);
  const samples = p.slice(p[d + 2], p[d + 2] + frame[7] * frame[11]);
  const up = u.slice(4, 7).map((v, i) => v - u[56 + i]), norm = Math.hypot(...up);
  const owner = createPointViewQualifier({ frame, samples, radius: u[89],
    camera: { position: u.slice(4, 7), up: up.map(v => v / norm), height: u[59] } });
  const plan = planPointViewQualification(owner, u, { coveragePhases });
  if (plan.qualifiedPixels !== plan.totalPixels) throw Error('Actual fixture view not continuously qualified');
  const leaves = plan.leaves.map(leaf => ({ ...leaf,
    packedDirections: leaf.directionBounds.map(range => [outwardF32(range[0], false), outwardF32(range[1], true)]) }));
  const rects = leaves.map(({ rectangle: r }) => `vec4u(${r.x0}u,${r.y0}u,${r.x1}u,${r.y1}u)`).join(',');
  const bounds = side => leaves.map(leaf => `vec3f(${leaf.packedDirections.map(range => literal(range[side])).join(',')})`).join(',');
  let code = await createPrimaryPointRootShader();
  const main = code.indexOf('@compute @workgroup_size(32) fn main(');
  if (main < 0) throw Error('Point view wrapper entry seam');
  code = code.slice(0, main).replace('@group(0) @binding(0) var<storage,read> queries:array<Query>;', '')
    .replace('@group(0) @binding(1) var<storage,read_write> results:array<vec4f>;', '@group(0) @binding(1) var<storage,read_write> results:array<vec4u>;');
  code += `
const rectangles=array<vec4u,${leaves.length}>(${rects});
const lowerBounds=array<vec3f,${leaves.length}>(${bounds(0)});
const upperBounds=array<vec3f,${leaves.length}>(${bounds(1)});
var<workgroup> failures:atomic<u32>;
var<workgroup> counted:atomic<u32>;
var<workgroup> unknown:atomic<u32>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) gid:vec3u,
  @builtin(local_invocation_index) lane:u32,@builtin(workgroup_id) group:vec3u){
  if(lane==0u){atomicStore(&failures,0u);atomicStore(&counted,0u);atomicStore(&unknown,0u);}
  workgroupBarrier();
  let width=u32(uResolution().x);let height=u32(uResolution().y);
  if(gid.x<width*height){
    let pixel=vec2u(gid.x%width,gid.x/width);
    let frag=vec2f(pixel)+vec2f(.5);
    let uv=(frag-.5*uResolution())/uResolution().y;
    let rd=proCameraRay(vec2f(uv.x,-uv.y),vec2f(0.),0.);
    var found=false;
    for(var i=0u;i<${leaves.length}u;i++){
      let rect=rectangles[i];
      if(all(pixel>=rect.xy)&&all(pixel<rect.zw)${omitLeaf ? '&& i!=0u' : ''}){
        found=true;
        if(!all(rd>=lowerBounds[i])||!all(rd<=upperBounds[i])){atomicAdd(&failures,1u);}
      }
    }
    if(!found){atomicAdd(&unknown,1u);}
    atomicAdd(&counted,1u);
  }
  workgroupBarrier();
  if(lane==0u){results[group.x]=vec4u(atomicLoad(&failures),atomicLoad(&counted),atomicLoad(&unknown),${MARKER}u);}
}`;
  const aa = coveragePhases.length !== 1 || coveragePhases[0] !== 0;
  if (aa) {
    const context = { window: {} };
    vm.runInNewContext(await readFile(join(ROOT, 'shaders/webgpu/ray-header.js'), 'utf8'), context);
    const offsets = context.window.EngineShaderChunks.webgpuRay.createCoverageSamplePatternWGSL();
    const replacements = [
      ['if(gid.x<width*height){\n    let pixel=vec2u(gid.x%width,gid.x/width);',
        `if(gid.x<width*height*${coveragePhases.length}u){\n    let phase=phases[gid.x/(width*height)];\n    let index=gid.x%(width*height);\n    let pixel=vec2u(index%width,index/width);`],
      ['let rd=proCameraRay(vec2f(uv.x,-uv.y),vec2f(0.),0.);',
        `let offset=coverageSampleFramebufferOffset(f32(phase));
    let sampleUv=vec2f(uv.x+offset.x/uResolution().y,-uv.y+offset.y*settings[29].w/uResolution().y);
    let rd=proCameraRay(sampleUv,vec2f(0.),0.);`],
    ];
    for (const [before, after] of replacements) {
      if (code.split(before).length !== 2) throw Error('Point view coverage fixture seam');
      code = code.replace(before, after);
    }
    code += `\nconst phases=array<u32,${coveragePhases.length}>(${coveragePhases.map(n => n + 'u').join(',')});\n` + offsets;
  }
  const totalRays = plan.totalPixels * coveragePhases.length;
  const groups = Math.ceil(totalRays / 64);
  const fixture = { schema: 1, code, entryPoint: 'main',
    buffers: [{ id: 'result', size: groups * 16, kind: 'storage' }, { id: 'uniform', path: 'uniform.bin', kind: 'uniform' }],
    groups: [[{ binding: 1, buffer: 'result' }, { binding: 2, buffer: 'uniform' }]],
    dispatch: [groups, 1, 1], output: 'result', outputBytes: groups * 16,
    completion: { strideWords: 4, offsetWords: 3, value: MARKER } };
  return { fixture, uniform: packet.resources.uniform, plan: { ...plan, leaves }, receipt: {
    sourceSha256: packet.sha256, codeSha256: hash(code), uniformSha256: hash(packet.resources.uniform),
    sourceIndexBytes: owner.byteLength, omitLeaf, groups, pixels: totalRays,
    ...(aa ? { coveragePhases: coveragePhases.slice(), pixelsPerPhase: plan.totalPixels } : {}) } };
}
export function verifyPointViewQualificationGpu(report, built) {
  if (report?.status !== 'PASS' || report.schema !== 1 || report.errors?.length !== 0
    || report.words?.length !== built.receipt.groups * 4 || report.completionRecords !== built.receipt.groups
    || !report.words.every(n => Number.isInteger(n) && n >= 0 && n <= 0xffffffff)) throw Error('Point view GPU report completion');
  let violations = 0, counted = 0, unknown = 0;
  for (let i = 0; i < built.receipt.groups; i++) {
    const [a, b, c, marker] = report.words.slice(i * 4, i * 4 + 4);
    const expected = Math.min(64, built.receipt.pixels - i * 64);
    if (marker !== MARKER || b !== expected || a > b || c > b) throw Error('Point view GPU group identity/count');
    violations += a; counted += b; unknown += c;
  }
  return { ok: violations === 0 && unknown === 0 && counted === built.receipt.pixels, violations, counted, unknown,
    scope: 'All actual GPU primary directions enclosed by continuous ray bundles; NOT GPU field derivative/nearest-hit or runtime admission' };
}
export async function buildPointViewRootFixture() {
  const raw = gunzipSync(await readFile(join(ROOT, 'docs/evidence/primary-source-capture-2026-11-03/source-34.airprimary.gz')));
  const packet = readPrimarySourcePacket(raw);
  const frames = await Promise.all(['on', 'off'].map(async mode => JSON.parse(await readFile(join(ROOT,
    'docs/evidence/primary-hit-grid-2026-11-03/' + mode + '-4000.json'), 'utf8'))));
  const built = await buildPrimaryPointRootFixture(packet, ...frames);
  let code = built.fixture.code;
  const begin = code.indexOf('var a=q.interval.y;var b=q.interval.z;'), finish = code.indexOf('let t=(a+b)*.5;', begin);
  if (begin < 0 || finish < begin) throw Error('Point view root fixture seam');
  code = code.slice(0, begin) + 'let qualified=pointViewQualifiedRoot(vec3f(0.),rd);let t=qualified.x;'
    + code.slice(finish + 'let t=(a+b)*.5;'.length);
  code = code.replace('let left=globalReliefField(rd*q.interval.y);let right=globalReliefField(rd*q.interval.z);', '')
    .replace('vec4f(canonical,globalReliefField(rd*q.interval.x),uv)', 'vec4f(canonical,globalReliefField(rd*q.interval.x),qualified.zw)')
    .replace('vec4f(left,right,t,globalReliefField(rd*t))', 'vec4f(globalReliefField(rd*qualified.z),globalReliefField(rd*qualified.w),t,globalReliefField(rd*t))')
    + createPointViewRootWGSL();
  built.fixture.code = code;
  built.receipt = { ...built.receipt, refinement: 'point-view-height-shell', codeSha256: hash(code) };
  return { packet, built };
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [command, directory, reportPath] = process.argv.slice(2);
  if (command === 'generate-root' || command === 'verify-root') {
    const { packet, built } = await buildPointViewRootFixture();
    if (command === 'generate-root') {
      await mkdir(directory, { recursive: true });
      for (const [name, bytes] of Object.entries(built.bytes)) await writeFile(join(directory, name + '.bin'), bytes);
      await writeFile(join(directory, 'fixture.json'), JSON.stringify(built.fixture));
      await writeFile(join(directory, 'receipt.json'), JSON.stringify(built.receipt, null, 2));
      console.log(JSON.stringify(built.receipt));
    } else {
      if (hash(await readFile(join(directory, 'fixture.json'))) !== hash(JSON.stringify(built.fixture))) throw Error('Point view root fixture identity');
      for (const [name, bytes] of Object.entries(built.bytes))
        if (hash(await readFile(join(directory, name + '.bin'))) !== hash(bytes)) throw Error('Point view root input identity');
      const report = JSON.parse(await readFile(reportPath, 'utf8'));
      const result = analyzePrimaryPointRootGpu(report, packet, built);
      const values = new Float32Array(new Uint32Array(report.words).buffer);
      result.sourceBracketWidthMeters = [Math.min(...result.witnesses.map((row, i) => values[i * 16 + 3] - values[i * 16 + 2])),
        Math.max(...result.witnesses.map((row, i) => values[i * 16 + 3] - values[i * 16 + 2]))];
      await writeFile(join(directory, 'analysis.json'), JSON.stringify(result, null, 2));
      const { witnesses, ...summary } = result; console.log(JSON.stringify(summary)); if (!result.ok) process.exitCode = 1;
    }
    process.exit();
  }
  const built = await buildPointViewQualificationFixture({ omitLeaf: command === 'generate-omitted' || command === 'verify-omitted',
    coveragePhases: process.argv.includes('--aa') ? [0, 1, 2, 3, 4] : [0] });
  if (command === 'generate' || command === 'generate-omitted') {
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, 'fixture.json'), JSON.stringify(built.fixture));
    await writeFile(join(directory, 'uniform.bin'), built.uniform);
    await writeFile(join(directory, 'plan.json'), JSON.stringify(built.plan, null, 2));
    await writeFile(join(directory, 'receipt.json'), JSON.stringify(built.receipt, null, 2));
    console.log(JSON.stringify(built.receipt));
  } else if (command === 'verify' || command === 'verify-omitted') {
    if (hash(await readFile(join(directory, 'fixture.json'))) !== hash(JSON.stringify(built.fixture))
      || hash(await readFile(join(directory, 'uniform.bin'))) !== hash(built.uniform)) throw Error('Point view executed fixture/input identity');
    const result = verifyPointViewQualificationGpu(JSON.parse(await readFile(reportPath, 'utf8')), built);
    await writeFile(join(directory, 'analysis.json'), JSON.stringify(result, null, 2)); console.log(JSON.stringify(result));
    if (command === 'verify-omitted' ? result.ok : !result.ok) process.exitCode = 1;
  } else throw Error('Expected generate/verify/generate-omitted/verify-omitted directory [report]');
}
