import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PNG } from 'pngjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { runNumericGpuFixture } from './indirect-energy-gpu.mjs';

export async function buildDofGatherImageFixture() {
  const { ray, builder, manifest } = await loadRayTransport('glass');
  const production = manifest.buildRayPassWGSL(ray, 'outputDof', { maxSpheres: 32 });
  const names = ['thinLensCocRadius', 'proCocPixels', 'proDepthAt', 'proClampPixel',
    'proGatherSample', 'proScreenDofColor', 'proScreenUv', 'hash', 'dofNoiseSeed'];
  const functions = names.map(name => builder.functionRange(production, name).text).join('\n');
  const width = 128, height = 80, pixels = width * height;
  const depth = new Float32Array(pixels * 4), radiance = new Float32Array(pixels * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4;
    let d = y < 20 ? -1 : 8;
    let color = y < 20 ? [0.015,0.025,0.05] : ((Math.floor(x/4)+Math.floor(y/4))%2 ? [0.32,0.19,0.09] : [0.09,0.055,0.025]);
    if ([20,52,84,116].some(px => Math.hypot(x-px,y-29) < 1.6)) color = [24,16,7];
    if (y === 8 && [24,64,104].includes(x)) color = [16,20,24];
    if (x >= 48 && x < 76 && y >= 43 && y < 73) { d = 2; color = [0.18,0.38,0.52]; }
    if (x >= 8 && x < 18 && y >= 43) { d = 0.8; color = [0.08,0.45,0.12]; }
    depth[i+3] = d; radiance.set([...color,1], i);
  }
  const source = `
struct Frame { flags1: vec4f, orbitalDetail: vec4f, prevCamRight: vec4f }
struct Hit { t: f32 }
var<private> u: Frame;
@group(0) @binding(0) var<storage, read_write> results: array<vec4f>;
@group(0) @binding(1) var gbufHit0: texture_storage_2d<rgba32float,read>;
@group(0) @binding(2) var colorInput: texture_2d<f32>;
fn uResolution() -> vec2f { return vec2f(${width},${height}); }
fn uFov() -> f32 { return 60.0; }
fn uFocusDist() -> f32 { return 2.0; }
fn uAperture() -> f32 { return 0.4; }
fn uEyeOffsetX() -> f32 { return 0.0; }
fn uTime() -> f32 { return 0.0; }
fn uDofNoiseResample() -> f32 { return 1.0; }
fn coverageSampleFramebufferOffset(phase: f32) -> vec2f { return vec2f(0.0); }
fn proOutputRadiance(pixel: vec2i) -> vec3f { return textureLoad(colorInput,pixel,0).rgb; }
${functions}
@compute @workgroup_size(64) fn checkMain(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= ${pixels*4}u) { return; }
  let mode = gid.x / ${pixels}u;
  let local = gid.x % ${pixels}u;
  let pixel = vec2i(i32(local % ${width}u),i32(local / ${width}u));
  u.flags1.w = f32(mode);
  let dims = textureDimensions(gbufHit0);
  let uv = proScreenUv(pixel,dims);
  let seed = dofNoiseSeed(uv,vec2f(11.7,29.3));
  let radius = sqrt(hash(seed)); let angle = hash(seed+vec2f(43.1,7.9))*6.2831853;
  let lensDisk = radius*vec2f(cos(angle),sin(angle));
  var hit: Hit; hit.t = textureLoad(gbufHit0,pixel).w;
  let color = proScreenDofColor(pixel,uv,lensDisk,dims,hit);
  results[gid.x] = vec4f(color,1.0);
}
`;
  const mutant = source.replace('results[gid.x] = vec4f(color,1.0);', 'results[gid.x] = vec4f(vec3f(-9876.0),1.0);');
  assert.notEqual(mutant, source);
  const compare = values => values.length === pixels*16 && values.every((v,i) => Number.isFinite(v) && (i%4 === 3 ? v === 1 : v >= 0 && v <= 32));
  return { source, mutant, floatCount: pixels*16, workgroups: Math.ceil(pixels*4/64), compare,
    textures: [{ width,height,data:depth,storage:true }, { width,height,data:radiance }], width,height,
    controlName: 'execution-control', scope: 'Actual DOF gather image, controlled texture scene, no final optics or FPS claim' };
}

async function main([modulePath, output]) {
  const fixture = await buildDofGatherImageFixture();
  const report = await runNumericGpuFixture(modulePath, output, fixture);
  const scale = 3, image = new PNG({ width: fixture.width*4*scale, height: fixture.height*scale });
  const values = report.planes.current.values;
  for (let mode=0; mode<4; mode++) for (let y=0;y<fixture.height;y++) for(let x=0;x<fixture.width;x++) {
    const index=(mode*fixture.width*fixture.height+y*fixture.width+x)*4;
    for(let dy=0;dy<scale;dy++) for(let dx=0;dx<scale;dx++) {
      const target=((y*scale+dy)*image.width+(mode*fixture.width+x)*scale+dx)*4;
      for(let c=0;c<3;c++) image.data[target+c]=Math.round(255*Math.pow(values[index+c]/(1+values[index+c]),1/2.2));
      image.data[target+3]=255;
    }
  }
  await writeFile(join(output,'gather-panels.png'),PNG.sync.write(image));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode=1; });
