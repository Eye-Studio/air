import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';

const hash = text => createHash('sha256').update(text).digest('hex');

function load(root, prefix) {
  const paths = ['engine/water/wave-model.js', 'shaders/webgpu/ray-water.js'];
  const sources = Object.fromEntries(paths.map(p => [p, readFileSync(resolve(root, p), 'utf8')]));
  const context = vm.createContext({ window: {} });
  for (const p of paths) vm.runInContext(sources[p], context);
  let shader = context.window.EngineShaderChunks.webgpuRay.createRayWaterWGSL();
  const names = [...shader.matchAll(/\b(?:fn|struct)\s+(\w+)/g)].map(m => m[1]);
  for (const name of names) shader = shader.replace(new RegExp(`\\b${name}\\b`, 'g'), `${prefix}${name}`);
  return { shader, sourceSha256: Object.fromEntries(paths.map(p => [p, hash(sources[p])])) };
}

// Actual old/new wave and intersection code executes in one GPU invocation.
// The continuation probe supplies generic three-buffer execution, not optics.
export function buildWaterWavePairedFixture(baselineRoot, candidateRoot, { perturbNormal = false, captureSamples = false } = {}) {
  const baseline = load(resolve(baselineRoot), 'baseline_');
  const candidate = load(resolve(candidateRoot), 'candidate_');
  const cases = [];
  const rays = [
    ['down', [0, 5, 0], [0, -1, 0]],
    ['underwater-up', [4, -4, 3], [0, 1, 0]],
    ['oblique', [-20, 4, 10], [.8, -.6, 0]],
    ['grazing', [-60, .15, 0], [.99995, -.01, 0]],
    ['disk-edge', [100.01, 3, 0], [-.2, -.9797959, 0]],
    ['outside-away', [110, 3, 0], [1, 0, 0]],
    ['near-crossing', [3, .0001, 2], [0, -1, 0]],
    ['horizontal', [-80, .4, -10], [1, 0, 0]],
  ];
  for (const storm of [0, .15, 1]) for (const speed of [0, 4, 12, 20]) {
    for (const time of [0, 12.5, 10000]) for (const [name, ro, rd] of rays) {
      const packet = Array(32).fill(0);
      packet[0] = packet[1] = 1; packet[4] = 100; packet[7] = storm;
      packet[12] = packet[17] = packet[22] = 1;
      packet[28] = cases.length % 2 ? -.8 : .6;
      packet[29] = cases.length % 2 ? .6 : -.8;
      packet[30] = speed; packet[31] = cases.length % 2 ? 128 : 256;
      packet[3] = cases.length % 4 ? 0 : .2;
      packet[4] = cases.length % 5 ? 100 : 50;
      let worldRo = ro, worldRd = rd;
      if (cases.length % 3 === 0) {
        packet[8] = 12; packet[9] = -7; packet[10] = 5;
        packet[12] = packet[17] = 0;
        packet[13] = 1; packet[16] = -1;
        worldRo = [12 - ro[1], ro[0] - 7, ro[2] + 5];
        worldRd = [-rd[1], rd[0], rd[2]];
      }
      cases.push({ name: `${name}-storm${storm}-wind${speed}-time${time}`, ro: worldRo, rd: worldRd, packet, time });
    }
  }
  const inputs = cases.flatMap(c => [...c.ro, 0, ...c.rd, c.time, ...c.packet, ...Array(48).fill(0)]).map(Math.fround);
  const preparedCheck = candidate.shader.includes('fn candidate_waterWaveSamplePrepared') ? `
   let prepared=candidate_waterWaveSamplePrepared(point,candidate_waterWavePrepareParams());
   let delta=abs(a-prepared);
   if(!all(delta<=vec3f(1.0e-7))){failures++;}
   if(waterSurface[30]==0.0 && any(prepared!=vec3f(0.0))){failures++;}
   sampleDelta=max(sampleDelta,max(delta.x,max(delta.y,delta.z)));
` : '';
  const shader = `
@group(0) @binding(0) var<storage,read> inputs:array<f32>;
@group(0) @binding(1) var<storage,read_write> records:array<f32>;
@group(0) @binding(2) var<storage,read_write> outputs:array<vec4f>;
var<private> waterSurface:array<f32,32>;
var<private> sampleTime:f32;
fn uTime()->f32{return sampleTime;}
${baseline.shader}
${candidate.shader}
@compute @workgroup_size(64) fn seed(@builtin(global_invocation_id) gid:vec3u){}
@compute @workgroup_size(64) fn expand(@builtin(global_invocation_id) gid:vec3u){
 if(gid.x>=arrayLength(&inputs)/88u){return;}
 let offset=gid.x*88u;
 for(var i=0u;i<32u;i++){waterSurface[i]=inputs[offset+8u+i];}
 sampleTime=inputs[offset+7u];
 let ro=vec3f(inputs[offset],inputs[offset+1u],inputs[offset+2u]);
 let rd=vec3f(inputs[offset+4u],inputs[offset+5u],inputs[offset+6u]);
 var failures=0u;
 var sampleDelta=0.0;
 for(var i=0u;i<4u;i++){
   let point=ro.xz+f32(i)*17.125*rd.xz;
   let a=baseline_waterWaveSample(point);
   let b=candidate_waterWaveSample(point);
   sampleDelta=max(sampleDelta,max(abs(a.x-b.x),max(abs(a.y-b.y),abs(a.z-b.z))));
   if(any(bitcast<vec3u>(a)!=bitcast<vec3u>(b))){failures++;}
   ${preparedCheck}
 }
 let a=baseline_intersectWaterSurface(ro,rd);
 var b=candidate_intersectWaterSurface(ro,rd);
 ${perturbNormal ? 'b.y+=0.01;' : ''}
 if(any(bitcast<vec4u>(a)!=bitcast<vec4u>(b))){failures++;}
 outputs[gid.x*2u+1u]=vec4f(f32(failures),${captureSamples ? 'sampleDelta' : 'abs(a.x-b.x)'},length(a.yzw-b.yzw),1.0);
}
@compute @workgroup_size(64) fn lighting(@builtin(global_invocation_id) gid:vec3u){}
@compute @workgroup_size(64) fn compose(@builtin(global_invocation_id) gid:vec3u){}
@compute @workgroup_size(64) fn reference(@builtin(global_invocation_id) gid:vec3u){
 if(gid.x>=arrayLength(&inputs)/88u){return;}
 outputs[gid.x*2u]=vec4f(0.0,0.0,0.0,1.0);
}`;
  return { format: 'direct-continuation-probe-v2', input_stride: 352, record_stride: 816,
    shader, inputs, names: cases.map(c => c.name), expected: cases.map(() => [0, 0, 0, 1]),
    baselineSourceSha256: baseline.sourceSha256, candidateSourceSha256: candidate.sourceSha256,
    shaderSha256: hash(shader), perturbNormal, captureSamples,
    scope: 'Actual paired standalone wave and root bitwise comparison; prepared samples finite/absolute 1e-7 comparison and exact zero-energy. No optics, whole-frame, M4 or speed acceptance.' };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [baseline, candidate, output, negative] = process.argv.slice(2);
  if (!baseline || !candidate || !output || (negative && !['perturb-normal', 'capture-samples'].includes(negative))) {
    throw new Error('Usage: water-wave-paired-fixture.mjs baselineRoot candidateRoot fresh.json [perturb-normal|capture-samples]');
  }
  const fixture = buildWaterWavePairedFixture(baseline, candidate, { perturbNormal: negative === 'perturb-normal', captureSamples: negative === 'capture-samples' });
  writeFileSync(resolve(output), JSON.stringify(fixture), { flag: 'wx' });
  console.log(JSON.stringify({ cases: fixture.names.length, shaderSha256: fixture.shaderSha256, perturbNormal: fixture.perturbNormal }));
}
