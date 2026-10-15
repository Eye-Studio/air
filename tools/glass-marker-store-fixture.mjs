import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';

const hash = text => createHash('sha256').update(text).digest('hex');
const normalize = text => text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, '').replace(/\s+/g, '');

export async function selectedGlassSource(root) {
  const context = { window: {} }, sources = {};
  const load = file => {
    const text = readFileSync(resolve(root, file), 'utf8');
    sources[file] = hash(text);
    vm.runInContext(text, context, { filename: file });
  };
  for (const [file, method] of [['water-secondary-registration.mjs', 'registerWaterSecondaryGeometry'],
    ['surface-wetness-registration.mjs', 'registerSurfaceWetness']]) {
    const full = resolve(root, 'shaders/webgpu', file);
    if (existsSync(full)) {
      sources[`shaders/webgpu/${file}`] = hash(readFileSync(full, 'utf8'));
      (await import(pathToFileURL(full).href))[method](context.window);
    }
  }
  vm.createContext(context);
  load('engine/ring.js');
  load('engine/water/wave-model.js');
  const files = readdirSync(resolve(root, 'shaders/webgpu')).filter(n => n.startsWith('ray-')
    && n.endsWith('.js') && n !== 'ray-pass-manifest.js').sort();
  for (const file of [...files, 'ray-pass-manifest.js']) load(`shaders/webgpu/${file}`);
  const builder = context.window.EngineGlassTransportBuilder;
  const source = context.window.EngineRayPassManifest.buildRayPassWGSL(
    context.window.EngineShaderChunks.webgpuRay, 'glass', { maxSpheres: 32 });
  return { builder, result: builder.generateGlassContinuations(source), sourceSha256: sources };
}

export function extractOwnership(selected) {
  const { builder, result } = selected;
  const entry = file => builder.functionRange(result.files[file], 'glassMain').text.replace(/\r/g, '');
  const prepare = entry('glass-prepare.wgsl');
  const prefixEnd = prepare.indexOf('  let hit = loadPrimaryHit(pixel);');
  if (prefixEnd < 0) throw new Error('Unsupported prepare hit policy');
  const prefix = prepare.slice(prepare.indexOf('{') + 1, prefixEnd);
  if (!prefix.includes('recordIndex >= arrayLength(&glassStageRecords)') || !prefix.includes('textureDimensions(gbufHit0)')) {
    throw new Error('Unsupported prepare bounds/capacity policy');
  }
  const tail = prepare.slice(prefixEnd, -1);
  const expected = `let hit = loadPrimaryHit(pixel);
    if (hit.t >= 0.0 && hit.isRing > 0.5) {
      let baseUv = proScreenUv(pixel, dims);
      let camPos = uCamPos();
      let rd = proCameraRay(baseUv, vec2f(0.0), 0.0);
      let record = glassStagePrepare(camPos, rd, hit);
      glassStageRecords[recordIndex].base = record;
    } else { glassStageRecords[recordIndex].base.isGlass = 0.0; }`;
  if (normalize(tail) !== normalize(expected) && normalize(tail) !== normalize(expected.replace('let record =', 'var record ='))) {
    throw new Error('Unsupported prepare marker-only ownership policy');
  }
  const consumers = {};
  for (const file of ['glass-expand.wgsl', 'glass-lighting.wgsl']) {
    const text = entry(file);
    const end = text.indexOf('  for (var legIndex');
    const body = text.slice(text.indexOf('{') + 1, end);
    const guard = 'if (glassStageRecords[recordIndex].base.isGlass < 0.5) { return; }';
    const beforeGuard = normalize(body.slice(0, body.indexOf(guard)));
    const afterGuard = normalize(body.slice(body.indexOf(guard) + guard.length));
    const validLoad = [
      'let base = glassStageRecords[recordIndex].base;',
      'let legCount = u32(glassStageRecords[recordIndex].base.legCount);',
    ].some(load => normalize(load) === afterGuard);
    if (end < 0 || !body.includes(guard) || !validLoad
      || beforeGuard.includes('glassStageRecords[')) {
      throw new Error('Unsupported consumer marker-before-aggregate policy');
    }
    consumers[file] = body;
  }
  const compose = entry('glass-compose.wgsl');
  const match = compose.match(/if \(glassStageRecords\[recordIndex\]\.base\.isGlass > 0\.5\) \{/);
  const beforeComposeGuard = match ? normalize(compose.slice(compose.indexOf('{') + 1, match.index)) : '';
  if (!match || beforeComposeGuard.includes('glassStageRecords[')) {
    throw new Error('Unsupported compose marker-before-aggregate policy');
  }
  const layouts = result.manifest.layouts;
  if (layouts.GlassStagePixel.stride !== 528 || layouts.GlassContinuationPixel.stride !== 3024
    || layouts.GlassContinuationPixel.members[1].offset !== 528) throw new Error('Unsupported glass ABI');
  const declarations = ['Hit', 'GlassStageLeg', 'GlassStagePixel', 'GlassContinuationLeaf', 'GlassContinuationParent', 'GlassContinuationPixel'].map(name => {
    const m = result.files['glass-prepare.wgsl'].match(new RegExp(`struct ${name}\\s*\\{[\\s\\S]*?\\}`));
    if (!m) throw new Error(`Unsupported ABI declaration ${name}`);
    return m[0];
  }).join('\n');
  const scalars = [];
  function walk(name, path, offset) {
    for (const member of layouts[name].members) {
      const p = `${path}.${member.name}`, o = offset + member.offset;
      if (member.type === 'f32') scalars.push({ path: p, offset: o });
      else if (/^vec[234]f$/.test(member.type)) {
        for (let i = 0; i < Number(member.type[3]); i++) scalars.push({ path: `${p}.${'xyzw'[i]}`, offset: o + i * 4 });
      } else if (layouts[member.type]) walk(member.type, p, o);
      else if (/^array<\w+, \d+>$/.test(member.type)) {
        const [, type, count] = member.type.match(/^array<(\w+), (\d+)>$/);
        for (let i = 0; i < Number(count); i++) walk(type, `${p}[${i}]`, o + i * layouts[type].stride);
      } else throw new Error(`Unsupported field ABI ${member.type}`);
    }
  }
  walk('GlassStagePixel', 'base', 0);
  const baseWords = scalars.length;
  for (let i = 0; i < 3; i++) walk('GlassContinuationParent', `parents[${i}]`, 528 + i * layouts.GlassContinuationParent.stride);
  return { prepare, prefix, tail, consumers, composeGuard: match[0], declarations, scalars, baseWords };
}

export async function buildGlassMarkerStoreFixture(root, { omitMarker = false } = {}) {
  const selected = await selectedGlassSource(resolve(root));
  const policy = extractOwnership(selected);
  const cases = [
    ['reuse-three-one-two', [[0, 1, 3], [-1, 1, 0], [0, 1, 1], [1, .5, 0], [1, 1, 2]]],
    ['thresholds', [[-0.000001, 1, 0], [0, .5, 0], [0, .500001, 3], [0, .499999, 0], [0, 1, 1]]],
    ['inactive-poison', [[-1, 0, 0], [-1, 1, 0], [1, 0, 0], [0, 1, 2], [-1, 1, 0]]],
  ];
  const inputs = cases.flatMap(([, phases]) => [...phases.flat(), ...Array(120 - phases.length * 3).fill(0)]);
  const adapt = text => text.replaceAll('textureDimensions(gbufHit0)', 'fixtureDimensions()');
  const tail = omitMarker ? policy.tail.replace('glassStageRecords[recordIndex].base.isGlass = 0.0;', '') : policy.tail;
  const value = (field, i) => field.path === 'base.isGlass' ? '1.0' : field.path === 'base.legCount'
    ? 'inputs[current * 120u + phase * 3u + 2u]' : `f32(${i + 2}u + phase * 1000u)`;
  const fields = policy.scalars;
  const poison = i => i % 2 ? '0x7fc01234u' : '0x42f60000u';
  const shader = `${policy.declarations}
@group(0) @binding(0) var<storage,read> inputs: array<f32>;
@group(0) @binding(1) var<storage,read_write> glassStageRecords: array<GlassContinuationPixel>;
@group(0) @binding(2) var<storage,read_write> outputs: array<vec4f>;
var<private> current: u32;
var<private> phase: u32;
var<private> audit: vec3u;
fn fixtureDimensions() -> vec2u { return vec2u(arrayLength(&inputs)/120u,1u); }
fn proPixelCoord(gid: vec3u) -> vec2i { return vec2i(i32(gid.x),0); }
fn proScreenUv(pixel:vec2i,dims:vec2u)->vec2f { return vec2f(0.0); }
fn uCamPos()->vec3f { return vec3f(0.0); }
fn proCameraRay(uv:vec2f,j:vec2f,a:f32)->vec3f { return vec3f(0.0,0.0,1.0); }
fn loadPrimaryHit(pixel:vec2i)->Hit {
 var hit:Hit; hit.t=inputs[current*120u+phase*3u]; hit.isRing=inputs[current*120u+phase*3u+1u]; return hit;
}
fn glassStagePrepare(ro:vec3f,rd:vec3f,hit:Hit)->GlassStagePixel {
 var base:GlassStagePixel;
 ${fields.slice(0, policy.baseWords).map((f, i) => `${f.path} = ${value(f, i)};`).join('\n')}
 return base;
}
fn prepare(gid:vec3u) { ${adapt(policy.prefix + tail)} }
fn expandConsumer(gid:vec3u) { ${adapt(policy.consumers['glass-expand.wgsl'])}
 audit.x += ${policy.consumers['glass-expand.wgsl'].includes('let legCount =') ? 'legCount' : 'u32(base.legCount)'};
}
fn lightConsumer(gid:vec3u) { ${adapt(policy.consumers['glass-lighting.wgsl'])}
 audit.y += ${policy.consumers['glass-lighting.wgsl'].includes('let legCount =') ? 'legCount' : 'u32(base.legCount)'};
}
fn composeConsumer(recordIndex:u32) { ${policy.composeGuard}
 audit.z += 1u;
} }
@compute @workgroup_size(64) fn seed(@builtin(global_invocation_id) gid:vec3u) {
 if(gid.x>=arrayLength(&glassStageRecords)){return;}
 ${fields.map((f, i) => `glassStageRecords[gid.x].${f.path}=bitcast<f32>(${poison(i)});`).join('\n')}
}
@compute @workgroup_size(64) fn expand(@builtin(global_invocation_id) gid:vec3u) {
 if(gid.x>=arrayLength(&glassStageRecords)){return;} current=gid.x;
 var failures=0u;
 for(phase=0u;phase<5u;phase++) {
 ${fields.map((f, i) => `let before${i}=bitcast<u32>(glassStageRecords[current].${f.path});`).join('\n')}
 let isActive=inputs[current*120u+phase*3u]>=0.0 && inputs[current*120u+phase*3u+1u]>0.5;
 prepare(gid);
 ${fields.map((f, i) => i >= policy.baseWords ? `if(bitcast<u32>(glassStageRecords[current].${f.path}) != before${i}){failures++;}` : `if(isActive) { if(glassStageRecords[current].${f.path} != ${value(f, i)}){failures++;} }
 else { if(bitcast<u32>(glassStageRecords[current].${f.path}) != ${f.path === 'base.isGlass' ? '0u' : `before${i}`}){failures++;} }`).join('\n')}
 let old=audit;
 expandConsumer(gid); lightConsumer(gid); composeConsumer(current);
 let delta=audit-old;
 let n=u32(inputs[current*120u+phase*3u+2u]);
 if(any(delta != select(vec3u(0u),vec3u(n,n,1u),isActive))){failures++;}
 }
 outputs[current*2u+1u]=vec4f(f32(failures),1.0,1.0,1.0);
}
@compute @workgroup_size(64) fn lighting(@builtin(global_invocation_id) gid:vec3u) {}
@compute @workgroup_size(64) fn compose(@builtin(global_invocation_id) gid:vec3u) {
}
@compute @workgroup_size(64) fn reference(@builtin(global_invocation_id) gid:vec3u) {
 if(gid.x>=arrayLength(&glassStageRecords)){return;} outputs[gid.x*2u]=vec4f(0.0,1.0,1.0,1.0);
}`;
  return { format: 'glass-continuation-probe-v2', input_stride: 480, record_stride: 3024,
    shader, inputs, expected: cases.map(() => [0, 1, 1, 1]), names: cases.map(c => c[0]), omitMarker,
    sourceSha256: selected.sourceSha256, shaderSha256: hash(shader),
    semanticBaseWords: policy.baseWords, semanticParentWords: fields.length - policy.baseWords, phases: cases.map(c => c[1]),
    extractedSha256: { prepare: hash(policy.prepare), ...Object.fromEntries(Object.entries(policy.consumers).map(([k,v]) => [k,hash(v)])) },
    scope: 'Ownership only: exact selected prepare body and consumer guard prefixes; finite prepare stub, no parent transport. Semantic base fields checked bitwise for inactive preservation, including NaN poison. ABI padding is not owned or checked. No optics, rendering, performance or GPU acceptance from generation.' };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [root, output, flag] = process.argv.slice(2);
  if (!root || !output || (flag && flag !== '--omit-marker') || process.argv.length > 5) {
    throw new Error('Usage: glass-marker-store-fixture.mjs <source-root> <fresh.json> [--omit-marker]');
  }
  const fixture = await buildGlassMarkerStoreFixture(root, { omitMarker: flag === '--omit-marker' });
  writeFileSync(resolve(output), JSON.stringify(fixture), { flag: 'wx' });
  console.log(JSON.stringify({ cases: fixture.names.length, omitMarker: fixture.omitMarker, shaderSha256: fixture.shaderSha256 }));
}
