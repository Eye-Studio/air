import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { pathToFileURL } from 'node:url';

const root = new URL('../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');
function fn(source, name) {
  const start = source.indexOf(`fn ${name}(`), open = source.indexOf('{', start);
  if (start < 0 || open < 0) throw Error('Missing actual function ' + name);
  let end = open + 1, depth = 1;
  while (depth && end < source.length) {
    if (source[end] === '{') depth++;
    if (source[end] === '}') depth--;
    end++;
  }
  if (depth) throw Error('Unclosed actual function ' + name);
  return source.slice(start, end);
}
function patch(height, originX = 0) {
  const cells = 16, spacing = 8, values = new Float32Array(32 + 17 * 17);
  values.set([1, 1, cells, spacing, -64, 64, -64, 64, height, height,
    originX, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]);
  values.fill(height, 32);
  return Array.from(values);
}
function atlas() {
  const a = patch(-12, -64), b = patch(12, 64), values = new Float32Array(32 + a.length + b.length);
  values.set([2, 1, 2, values.length]); values[8] = 32; values[9] = 32 + a.length;
  values.set(a, 32); values.set(b, 32 + a.length);
  return Array.from(values);
}
export function buildBodyGeometryFixture() {
  const context = { window: {} };
  for (const file of ['wgsl-module-selector', 'global-relief', 'ray-intersections'])
    vm.runInNewContext(read(`shaders/webgpu/${file}.js`), context);
  const ray = context.window.EngineShaderChunks.webgpuRay;
  const actual = ray.createRayIntersectionsWGSL({ globalRelief: true });
  const stop = actual.indexOf('fn intersectBoxDistance(');
  if (stop < 0) throw Error('Missing intersection extraction boundary');
  const header = read('shaders/webgpu/ray-header.js');
  const constants = header.match(/const TERRAIN_GPU_VERSION: f32 = 1\.0;[\s\S]*?const TERRAIN_MAX_CELLS: i32 = 512;/)?.[0];
  if (!constants) throw Error('Terrain ABI constants changed');
  const code = context.window.EngineWgslModuleSelector.selectStageModuleSource(`
${constants}
struct Case { origin:vec4f, direction:vec4f };
var<private> current:Case;
fn uGravityBodyRadius()->f32{return 6371000.;}
fn uCamPos()->vec3f{return current.origin.xyz;}
fn uCameraHeight()->f32{return current.origin.w;}
fn uBodyCenter()->vec3f{return vec3f(0.,-6371000.,0.);}
@group(0) @binding(0) var<storage,read> cases:array<Case>;
@group(0) @binding(1) var<storage,read_write> results:array<vec4u>;
@group(0) @binding(16) var<storage,read> terrainPatch:array<f32>;
${actual.slice(0, stop)}
${fn(actual, 'gravityBodyOccluded')}
@compute @workgroup_size(32) fn main(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=arrayLength(&cases)){return;}current=cases[id.x];
 let reference=intersectGravityBody(current.origin.xyz,current.direction.xyz)>0.;
 let candidate=gravityBodyOccluded(current.origin.xyz,current.direction.xyz);
 results[id.x]=vec4u(u32(reference),u32(candidate),1234u,id.x+1u);
}`, 'main');
  const cases = [];
  for (const x of [-128, -64, -32, 0, 32, 64, 128])
    for (const z of [-64, 0, 64]) for (const y of [-15, -3, .02, 2, 20, 100, 1000])
      for (const rd of [[0,-1,0],[0,1,0],[1,0,0],[1,-.1,0],[.1,-2,.1],[-.1,.2,.01]]) {
        const radius = Math.hypot(x, 6371000 + y, z);
        cases.push([x, y, z, radius - 6371000, ...rd, 0]);
      }
  // Independent classification controls: no surface above100m, and the
  // reference sphere/resident patch must intersect a vertical downward ray.
  cases.push([0,100,0,100,0,1,0,0], [0,100,0,100,0,-1,0,0]);
  const global = new Float32Array(16 + 16 * 8);
  global.set([1,1,16,8,0,0,1,0,0]);
  const disabledGlobal = Array.from(global); disabledGlobal[1] = 0;
  const disabledTerrain = new Array(32).fill(0); disabledTerrain[0] = 1;
  const scenarios = [];
  for (const enabled of [false, true]) for (const [label, terrain] of [
    ['none', disabledTerrain], ['valley', patch(-12)], ['peak', patch(12)], ['atlas', atlas()],
  ]) scenarios.push({ label: `${enabled ? 'global' : 'sphere'}-${label}`,
    global: enabled ? Array.from(global) : disabledGlobal, terrain });
  return { scope: 'actual shared root/mask/triangle kernels; synthetic geometry, not image/FPS', code, cases, scenarios };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.stdout.write(JSON.stringify(buildBodyGeometryFixture()));
