import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';

const stride = 88;
const reserved = 2;
const metadata = 64;
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
const hash = text => createHash('sha256').update(text).digest('hex');

// Independent analytic spheres and authored flat rectangles, not a CPU DDA port.
export function cpuGravityOccludes({ ro, rd, radius, height }, patches) {
  if (radius < .5) return false;
  const center = [0, -radius - height, 0];
  const oc = ro.map((x, i) => x - center[i]);
  const a = dot(rd, rd), b = dot(oc, rd), c = dot(oc, oc) - radius * radius;
  const disc = b * b - a * c;
  if (disc >= 0) {
    for (const t of [(-b - Math.sqrt(disc)) / a, (-b + Math.sqrt(disc)) / a]) {
      if (t <= .01) continue;
      const p = ro.map((x, i) => x + rd[i] * t);
      const masked = patches.some(patch => p[1] > center[1]
        && p[0] >= patch.x - 8 && p[0] <= patch.x + 8 && Math.abs(p[2]) <= 8);
      if (!masked) return true;
    }
  }
  const minT = Math.max(.0001, Math.max(1, ...ro.map(Math.abs)) * .000001);
  return patches.some(patch => {
    if (rd[1] === 0) return false;
    const t = (patch.y - ro[1]) / rd[1];
    const x = ro[0] + rd[0] * t, z = ro[2] + rd[2] * t;
    return t > minT && t <= 1e12 && x >= patch.x - 8 && x <= patch.x + 8 && Math.abs(z) <= 8;
  });
}

export function buildGravityOcclusionFixture(root, { terrain = 'v2', missControl = false } = {}) {
  if (!['sphere', 'v1', 'v2'].includes(terrain)) throw new Error('terrain must be sphere, v1 or v2');
  root = resolve(root);
  const sourcePaths = ['shaders/webgpu/ray-intersections.js', 'shaders/webgpu/ray-header.js',
    'shaders/webgpu/ray-glass-transport-builder.js'];
  const sources = Object.fromEntries(sourcePaths.map(path => [path, readFileSync(resolve(root, path), 'utf8')]));
  const context = { window: {} };
  vm.createContext(context);
  vm.runInContext(sources[sourcePaths[0]], context);
  vm.runInContext(sources[sourcePaths[2]], context);
  const selected = context.window.EngineShaderChunks.webgpuRay.createRayIntersectionsWGSL();
  const range = name => context.window.EngineGlassTransportBuilder.functionRange(selected, name);
  const shell = range('intersectGravityBodyShellRange').text;
  const boolean = range('gravityBodyOccludes').text;
  const start = selected.indexOf(shell), end = selected.indexOf(boolean) + boolean.length;
  if (start < 0 || end <= start) throw new Error('Gravity extraction markers missing');
  const helpers = range('intersectSphereRange').text + '\n' + selected.slice(start, end);
  if (/BoxPrim|fn intersectBox/.test(helpers)) throw new Error('Extraction includes unrelated box helpers');
  const constants = sources[sourcePaths[1]].match(/^const TERRAIN_\w+:\s*(?:f32|i32|u32)\s*=\s*[^;]+;/gm);
  if (!constants?.length) throw new Error('Terrain header constants missing');
  const slots = Object.fromEntries(constants.map(line => {
    const match = line.match(/^const (\w+):\s*\w+\s*=\s*([\d.]+)[uif]?;/);
    if (!match) throw new Error(`Unsupported terrain constant: ${line}`);
    return [match[1], Number(match[2])];
  }));
  if (slots.TERRAIN_HEADER_FLOATS !== 32) throw new Error('Review changed terrain header ABI');
  const patches = terrain === 'sphere' ? [] : terrain === 'v1' ? [{ x: 0, y: -4 }]
    : [{ x: 0, y: -4 }, { x: 100, y: -2 }];
  const cases = [];
  function add(name, ro, rd, radius = 1000, height = 2) {
    const c = { name, ro: ro.map(Math.fround), rd: rd.map(Math.fround),
      radius: Math.fround(radius), height: Math.fround(height) };
    if (!c.ro.every(Number.isFinite) || !c.rd.every(Number.isFinite) || dot(c.rd, c.rd) === 0) {
      throw new Error('Only finite nonzero authored rays are supported');
    }
    cases.push(c);
  }
  // Outside the resident rectangles: sphere coverage remains independent of terrain mode.
  for (const radius of [1000, 6371000]) {
    add(`day-${radius}`, [32, 0, 0], [0, 1, 0], radius);
    add(`night-near-${radius}`, [32, 0, 0], [0, -1, 0], radius);
    add(`grazing-miss-${radius}`, [32, 0, 0], [1, 0, 0], radius);
    add(`grazing-hit-${radius}`, [32, 0, 0], [0, -.25, Math.sqrt(1 - .25 ** 2)], radius);
    add(`far-${radius}`, [32, 100000, 0], [0, -1, 0], radius);
    add(`inside-${radius}`, [32, -100, 0], [0, 1, 0], radius);
  }
  for (const height of [0, .009, .011]) {
    // Bracket the self-hit floor without an ambiguous rounded quadratic equality.
    add(`sphere-threshold-${height}`, [0, 0, 0], [0, 1, 0], 1, -height);
  }
  add('radius-disabled', [0, 0, 0], [0, -1, 0], .499);
  add('radius-enabled', [0, 0, 0], [0, -1, 0], .5);
  for (const patch of patches) {
    add(`patch-${patch.x}-down`, [patch.x, 0, 0], [0, -1, 0]);
    add(`patch-${patch.x}-below-base-up`, [patch.x, patch.y - 1, 0], [0, 1, 0]);
    add(`patch-${patch.x}-masked-up`, [patch.x, patch.y + .5, 0], [0, 1, 0]);
    add(`patch-${patch.x}-far-root`, [patch.x, patch.y + .5, 0], [0, -1, 0]);
    add(`patch-${patch.x}-edge`, [patch.x + 8, 0, 8], [0, -1, 0]);
  }
  if (terrain === 'v2') {
    // Use the tangent patch at x=0 via a higher camera: sphere exit is masked.
    for (const delta of [0, .00005, .0002]) {
      add(`terrain-threshold-${delta}`, [0, -4 - delta, 0], [0, 1, 0], 1000, 4);
    }
  }
  const inputs = new Float32Array((reserved + cases.length) * stride);
  function packet(base, patch) {
    const put = (name, value) => { inputs[base + slots[`TERRAIN_HDR_${name}`]] = value; };
    for (const [name, value] of Object.entries({ VERSION: 1, ENABLED: 1, CELLS: 1, SPACING: 16,
      MIN_X: -8, MAX_X: 8, MIN_Z: -8, MAX_Z: 8, MIN_Y: patch.y, MAX_Y: patch.y,
      ORIGIN_X: patch.x, EAST_X: 1, UP_Y: 1, SOUTH_Z: 1 })) put(name, value);
    inputs.fill(patch.y, base + 32, base + 36);
  }
  if (terrain === 'v1') packet(0, patches[0]);
  if (terrain === 'v2') {
    inputs[0] = 2; inputs[1] = 1; inputs[2] = patches.length; inputs[3] = 104;
    patches.forEach((patch, i) => { const base = 32 + i * 36; inputs[8 + i] = base; packet(base, patch); });
  }
  cases.forEach((c, i) => {
    const base = (i + reserved) * stride + metadata;
    inputs.set(c.ro, base); inputs.set(c.rd, base + 4);
    inputs[base + 8] = c.radius; inputs[base + 9] = c.height;
  });
  const shader = `
@group(0) @binding(0) var<storage,read> terrainPatch:array<f32>;
@group(0) @binding(1) var<storage,read_write> scratch:array<vec4f>;
@group(0) @binding(2) var<storage,read_write> outputs:array<vec4f>;
var<private> fixtureRadius:f32;
var<private> fixtureHeight:f32;
fn uCamPos()->vec3f {return vec3f(0.0);}
fn uBodyCenter()->vec3f {return vec3f(0.0,-fixtureRadius-fixtureHeight,0.0);}
fn uCameraHeight()->f32 {return fixtureHeight;}
fn uGravityBodyRadius()->f32 {return fixtureRadius;}
${constants.join('\n')}
${helpers}
fn evaluate(index:u32, candidate:bool)->vec4f {
 if(index<2u){return vec4f(0.0,0.0,1.0,1.0);}
 let base=index*88u+64u;
 let ro=vec3f(terrainPatch[base],terrainPatch[base+1u],terrainPatch[base+2u]);
 let rd=vec3f(terrainPatch[base+4u],terrainPatch[base+5u],terrainPatch[base+6u]);
 fixtureRadius=terrainPatch[base+8u]; fixtureHeight=terrainPatch[base+9u];
 let nearest=intersectGravityBody(ro,rd)>0.0;
 var blocked=nearest;
 if(candidate){let selectedBlocked=${missControl ? 'false' : 'gravityBodyOccludes(ro,rd)'}; blocked=selectedBlocked;}
 return vec4f(select(0.0,1.0,blocked),select(0.0,1.0,nearest),1.0,1.0);
}
@compute @workgroup_size(64) fn seed(@builtin(global_invocation_id) gid:vec3u) {}
@compute @workgroup_size(64) fn expand(@builtin(global_invocation_id) gid:vec3u) {}
@compute @workgroup_size(64) fn lighting(@builtin(global_invocation_id) gid:vec3u) {}
@compute @workgroup_size(64) fn compose(@builtin(global_invocation_id) gid:vec3u) {
 if(gid.x>=arrayLength(&terrainPatch)/88u){return;}
 outputs[2u*gid.x+1u]=evaluate(gid.x,true);
}
@compute @workgroup_size(64) fn reference(@builtin(global_invocation_id) gid:vec3u) {
 if(gid.x>=arrayLength(&terrainPatch)/88u){return;}
 outputs[2u*gid.x]=evaluate(gid.x,false);
}`;
  const expected = [[0, 0, 1, 1], [0, 0, 1, 1], ...cases.map(c => {
    const hit = Number(cpuGravityOccludes(c, patches));
    return [hit, hit, 1, 1];
  })];
  return { format: 'direct-continuation-probe-v2', input_stride: 352, record_stride: 816,
    shader, inputs: Array.from(inputs), expected, names: ['terrain-packet-0', 'terrain-packet-1', ...cases.map(c => c.name)],
    terrain, missControl, sourceSha256: Object.fromEntries(sourcePaths.map(p => [p, hash(sources[p])])),
    shaderSha256: hash(shader),
    scope: 'Unmodified selected sphere-range, full terrain and gravity helpers; CPU analytic spheres/flat rectangles. Boolean equivalence only, no distance, atmosphere integration, GPU or visual acceptance.' };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [root, output, terrain = 'v2', ...flags] = process.argv.slice(2);
  if (!root || !output || flags.length > 1 || flags.some(f => f !== '--miss-control')) {
    throw new Error('Usage: gravity-occlusion-fixture.mjs <source-root> <fresh.json> [sphere|v1|v2] [--miss-control]');
  }
  const fixture = buildGravityOcclusionFixture(root, { terrain, missControl: flags.length === 1 });
  writeFileSync(resolve(output), JSON.stringify(fixture), { flag: 'wx' });
  console.log(JSON.stringify({ cases: fixture.expected.length, terrain, missControl: fixture.missControl, shaderSha256: fixture.shaderSha256 }));
}
