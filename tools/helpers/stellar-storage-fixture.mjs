import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import vm from 'node:vm';

export const WIDTH = 32;
export function functionText(source, name) {
  const start = source.indexOf(`fn ${name}(`);
  if (start < 0) throw Error(`Missing ${name}`);
  let end = source.indexOf('{', start), depth = 1;
  while (depth && ++end < source.length) {
    if (source[end] === '{') depth++;
    if (source[end] === '}') depth--;
  }
  if (depth) throw Error(`Unclosed ${name}`);
  return source.slice(start, end + 1);
}

export async function selectedFixture(root) {
  const context = vm.createContext({window:{}}), hashes = {};
  for (const name of ['wgsl-module-selector', 'ray-stars', 'ray-sky', 'ray-atmosphere',
    'ray-atmosphere-transport', 'ray-finish-tone', 'ray-header', 'ray-pass-manifest']) {
    const path = `shaders/webgpu/${name}.js`, source = await readFile(resolve(root, path), 'utf8');
    hashes[path] = createHash('sha256').update(source).digest('hex');
    vm.runInContext(source, context);
  }
  const policyPath = resolve(root, 'shaders/webgpu/sunless-atmosphere.mjs');
  hashes['shaders/webgpu/sunless-atmosphere.mjs'] = createHash('sha256').update(await readFile(policyPath)).digest('hex');
  (await import(pathToFileURL(policyPath))).registerSunlessAtmosphere(context.window);
  const raw = context.window.EngineShaderChunks.webgpuRay;
  const provider = context.window.EngineRayPassManifest.createRuntimeRaySourceProvider(raw);
  if (provider.stellarSourceRevision !== 'radiometric-v2') throw Error('Expected radiometric-v2');
  const stars = provider.createRayStarsWGSL();
  const header = raw.createRayHeaderWGSL({maxSpheres:32});
  const solar = header.match(/const SOLAR_DIFFUSE_PER_UNIT[^;]+;\s*const SOLAR_IRRADIANCE_PER_UNIT[^;]+;/)?.[0];
  if (!solar) throw Error('Solar constants changed');
  return {hashes, revision:provider.stellarSourceRevision,
    stars:solar + '\n' + stars.slice(0, stars.indexOf('fn starHash(')) + '\n'
      + functionText(stars, 'starHash') + '\n' + functionText(stars, 'getStarField'),
    display:functionText(raw.createRayFinishToneWGSL(), 'displayTransfer')};
}

// Exact nearest-even binary16 conversion for nonnegative finite test radiance.
export function half(value, ftz = false) {
  if (!(value >= 0 && Number.isFinite(value))) throw RangeError('Finite nonnegative radiance required');
  if (value > 65504) throw RangeError('Half overflow outside fixture domain');
  if (!value) return 0;
  const quantum = value < 2 ** -14 ? 2 ** -24 : 2 ** (Math.floor(Math.log2(value)) - 10);
  const scaled = value / quantum, floor = Math.floor(scaled), fraction = scaled - floor;
  const rounded = (fraction > .5 || (fraction === .5 && floor % 2) ? floor + 1 : floor) * quantum;
  return ftz && rounded < 2 ** -14 ? 0 : rounded;
}
export function halfRTZ(value, ftz = false) {
  if (!(value >= 0 && Number.isFinite(value)) || value > 65504) throw RangeError('Finite nonnegative half-domain radiance required');
  if (!value) return 0;
  const quantum = value < 2 ** -14 ? 2 ** -24 : 2 ** (Math.floor(Math.log2(value)) - 10);
  const rounded = Math.floor(value / quantum) * quantum;
  return ftz && rounded < 2 ** -14 ? 0 : rounded;
}
export function halfNeighbors(value) {
  const lower = halfRTZ(value);
  if (lower === value) return [lower];
  const quantum = value < 2 ** -14 ? 2 ** -24 : 2 ** (Math.floor(Math.log2(value)) - 10);
  return [lower, lower + quantum];
}
export function halfNearestUp(value) {
  const neighbors = halfNeighbors(value);
  if (neighbors.length === 1) return neighbors[0];
  return value - neighbors[0] < neighbors[1] - value ? neighbors[0] : neighbors[1];
}
export function decodeHalf(bits) {
  const exponent = (bits >>> 10) & 31, mantissa = bits & 1023;
  const value = exponent === 0 ? mantissa * 2 ** -24
    : exponent === 31 ? (mantissa ? NaN : Infinity) : (1 + mantissa / 1024) * 2 ** (exponent - 15);
  return bits & 32768 ? -value : value;
}
export const display = x => Math.pow(x / (1 + x), .4545);
export function cpuReferences(raw, exposure, ftz = false, rounding = 'rne', filterRounding = rounding) {
  const select = mode => {
    if (mode === 'rne') return value => half(value, ftz);
    if (mode === 'rtz') return value => halfRTZ(value, ftz);
    if (mode === 'nearest-up') return value => {
      const rounded = halfNearestUp(value);
      return ftz && rounded < 2 ** -14 ? 0 : rounded;
    };
    throw Error('Unknown CPU rounding model');
  };
  const quantize = select(rounding), filter = select(filterRounding);
  const stored = raw.map((v,i) => i % 4 === 3 ? 1 : quantize(v));
  const copied = stored.map(quantize);
  const filtered = copied.map((v,i) => {
    const pixel = Math.floor(i / 4), channel = i % 4;
    return filter(.75 * v + .25 * copied[Math.min(pixel + 1, WIDTH - 1) * 4 + channel]);
  });
  const exposed = filtered.map((v,i) => i % 4 === 3 ? 1 : quantize(v * exposure));
  return {stored, copied, filtered, exposed,
    display:exposed.map((v,i) => i % 4 === 3 ? 1 : display(v))};
}

export function seedWGSL(fixture) {
  return `${fixture.stars}
@group(0) @binding(0) var<storage,read_write> raw: array<vec4f>;
@group(0) @binding(1) var outputTex: texture_storage_2d<rgba16float,write>;
@group(0) @binding(2) var<storage,read_write> directions: array<vec4f>;
@compute @workgroup_size(32) fn main(@builtin(global_invocation_id) id: vec3u) {
  let index=id.x; if(index>=32u){return;}
  // Each pair searches a deterministic disjoint cell range using the GPU's
  // actual production hash, avoiding CPU/GPU sin disagreement and empty sky.
  var cell=vec2f(0.0); var found=false;
  for(var k=0u;k<4096u;k++) {
    // Keep longitude in atan2's canonical range; vary latitude instead.
    cell=vec2f(f32(k%300u)-150.0,f32((index/2u)*18u+k/300u)-144.0);
    if(abs(cell.y)>155.0){continue;}
    if(starHash(vec3f(cell,3.1))>=0.996){found=true;break;}
  }
  let p=vec2f(starHash(vec3f(cell,11.3)),starHash(vec3f(cell,27.7)));
  let angle=(cell+p)/vec2f(54.0,108.0);
  let rd=vec3f(cos(angle.y)*cos(angle.x),sin(angle.y),cos(angle.y)*sin(angle.x));
  directions[index]=vec4f(rd,select(0.0,1.0,found));
  var color=getStarField(rd);
  if(index%2u==1u){color=vec3f(0.0);}
  raw[index]=vec4f(color,1.0);
  textureStore(outputTex,vec2i(i32(index),0),vec4f(color,1.0));
}`;
}

export function stageWGSL(mode, displaySource = '', exposure = 1) {
  if (!['copy','filter','expose','read'].includes(mode)) throw Error('Unknown stage');
  return `${displaySource}
@group(0) @binding(0) var source: texture_2d<f32>;
${mode === 'filter' ? '@group(0) @binding(1) var linearSampler: sampler;' : ''}
${mode === 'read' ? '@group(0) @binding(2) var<storage,read_write> result: array<vec4f>;' : '@group(0) @binding(2) var outputTex: texture_storage_2d<rgba16float,write>;'}
@compute @workgroup_size(32) fn main(@builtin(global_invocation_id) id: vec3u) {
  if(id.x>=32u){return;}
  let pixel=vec2i(i32(id.x),0);
  var color=${mode === 'filter' ? 'textureSampleLevel(source,linearSampler,vec2f((f32(id.x)+0.75)/32.0,0.5),0.0)' : 'textureLoad(source,pixel,0)'};
  ${mode === 'expose' ? `color=vec4f(color.rgb*${exposure}.0,1.0);` : ''}
  ${mode === 'read' ? `result[id.x]=${displaySource ? 'vec4f(displayTransfer(color.rgb),1.0)' : 'color'};` : 'textureStore(outputTex,pixel,color);'}
}`;
}
