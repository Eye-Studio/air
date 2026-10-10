import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { selectedTransportSource } from './glass-marker-store-fixture.mjs';

const hash = s => createHash('sha256').update(s).digest('hex');
const common = new Set(['base.modeSky', 'base.modeRing', 'base.modeWater', 'base.modeOrdinary',
  'base.camPos.x', 'base.camPos.y', 'base.camPos.z', 'base.preparedColor.x',
  'base.preparedColor.y', 'base.preparedColor.z', 'base.primaryHit.t', 'base.primaryHit.isWater']);

export function directBasePolicy(selected) {
  const { builder, result } = selected;
  const entry = file => builder.functionRange(result.files[file], 'directMain').text;
  const prepare = entry('direct-prepare.wgsl');
  const marker = '  let prepared = directStagePrepare(camPos, rd, hit);';
  const start = prepare.indexOf(marker);
  if (start < 0 || prepare.indexOf(marker, start + 1) >= 0) throw new Error('Unsupported direct producer');
  const stores = prepare.slice(start, -1);
  for (const field of ['modeSky', 'modeRing', 'modeWater', 'modeOrdinary', 'camPos', 'preparedColor', 'primaryHit.t', 'primaryHit.isWater']) {
    if (!stores.includes(`.base.${field} = prepared.base.${field};`)) throw new Error('Missing consumed base store');
  }
  if (!stores.includes('if (prepared.base.modeWater > 0.5) {\n    directStageRecords[recordIndex].base = prepared.base;')) {
    throw new Error('Missing water full-base ownership');
  }
  const compose = entry('direct-compose.wgsl');
  const light = entry('direct-lighting.wgsl');
  if (!compose.includes('lit = directStageCompose(directStageRecords[recordIndex]);')
    || !compose.includes('base.primaryHit, lit)') || !light.includes('base.modeSky > 0.5 ||')) {
    throw new Error('Unsupported consumed base policy');
  }
  const layouts = result.manifest.layouts;
  if (layouts.DirectContinuationPixel.stride !== 816 || layouts.DirectStageBase.stride !== 160) throw new Error('Unsupported direct ABI');
  const fields = [];
  const walk = (type, path) => {
    const array = /^array<(\w+), (\d+)>$/.exec(type);
    if (array) { for (let i = 0; i < +array[2]; i++) walk(array[1], `${path}[${i}]`); }
    else if (layouts[type]) for (const f of layouts[type].members) walk(f.type, path ? `${path}.${f.name}` : f.name);
    else if (/^vec[234]f$/.test(type)) for (const c of 'xyzw'.slice(0, +type[3])) fields.push(`${path}.${c}`);
    else if (type === 'f32') fields.push(path);
    else throw new Error(`Unsupported direct field ${type}`);
  };
  walk('DirectContinuationPixel', '');
  const declarations = Object.keys(layouts).map(name => {
    const match = result.files['direct-prepare.wgsl'].match(new RegExp(`struct ${name}\\s*\\{[\\s\\S]*?\\}`));
    if (!match) throw new Error('Missing direct declaration');
    return match[0];
  }).join('\n');
  return { prepare, stores, compose, light, declarations, fields };
}

export async function buildDirectBaseStoreFixture(root, { omitField = null } = {}) {
  const selected = await selectedTransportSource(resolve(root), 'direct');
  const p = directBasePolicy(selected);
  let stores = p.stores;
  if (omitField !== null) {
    if (!['primaryHit.t', 'modeWater', 'camPos'].includes(omitField)) throw new Error('Unsupported negative field');
    const line = `    directStageRecords[recordIndex].base.${omitField} = prepared.base.${omitField};`;
    if (stores.split(line).length !== 2) throw new Error('Missing negative-control store');
    stores = stores.replace(line, '');
  }
  const phases = [[3, 1, 0, 2, 1, 3], [0, 1, 2, 3, 0, 1], [1, 1, 3, 2, 0, 2], [2, 0, 1, 3, 1, 0]];
  const inputs = phases.flatMap(xs => [...xs, ...Array(88 - xs.length).fill(0)]);
  const mode = { 'base.modeSky': 0, 'base.modeOrdinary': 1, 'base.modeRing': 2, 'base.modeWater': 3 };
  const value = (f, i) => f in mode ? `select(0.0,1.0,mode==${mode[f]}u)`
    : f === 'base.primaryHit.isWater' ? 'select(0.0,1.0,mode==3u)'
    : f === 'parent.rayCount' ? 'select(1.0,2.0,mode==3u)' : `f32(${i + 1}u+phase*1000u)`;
  const owned = f => common.has(f) ? 'true' : f.startsWith('base.') ? 'mode==3u'
    : f === 'parent.rayCount' || f.startsWith('parent.leaves[0].') ? '(mode==1u || mode==3u)' : 'mode==3u';
  const adapt = fn => fn.replace('fn directMain(@builtin(global_invocation_id) gid: vec3u)',
    'fn fixtureConsumer(gid:vec3u)').replaceAll('textureDimensions(gbufHit0)', 'fixtureDimensions()')
    .replace('textureStore(litColor, pixel, vec4f(lit, 1.0));', 'composed=lit;');
  const light = adapt(p.light).replace('fixtureConsumer', 'fixtureLight');
  const compose = adapt(p.compose).replace('fixtureConsumer', 'fixtureCompose');
  const beer = selected.builder.functionRange(selected.source, 'attenuatePrimaryWater').text;
  const shader = `${p.declarations}
@group(0) @binding(0) var<storage,read> inputs:array<f32>;
@group(0) @binding(1) var<storage,read_write> directStageRecords:array<DirectContinuationPixel>;
@group(0) @binding(2) var<storage,read_write> outputs:array<vec4f>;
var<private> phase:u32;
var<private> current:u32;
var<private> composed:vec3f;
fn fixtureDimensions()->vec2u{return vec2u(arrayLength(&inputs)/88u,1u);}
fn proPixelCoord(gid:vec3u)->vec2i{return vec2i(i32(gid.x),0);}
fn directStagePrepare(cam:vec3f,rd:vec3f,hit:Hit)->DirectContinuationPixel {
 var expected:DirectContinuationPixel;
 let mode=u32(inputs[current*88u+phase]);
 ${p.fields.map((f,i) => `expected.${f}=${value(f,i)};`).join('\n')}
 return expected;
}
fn waterContains(ro:vec3f)->bool{return (phase%2u)==0u && ro.x>0.0;}
fn waterAttenuation(t:f32)->vec3f{return vec3f(1.0/(1.0+t));}
${beer}
fn directLightLeaf(leaf:DirectContinuationLeaf,waterMode:bool)->vec3f {
 return leaf.ro+leaf.rd+leaf.hit.color+leaf.hit.normal+vec3f(leaf.hit.t);
}
fn directStageCompose(record:DirectContinuationPixel)->vec3f {
 return record.base.rd+record.base.primaryHit.normal+record.parent.leaves[0].color;
}
fn fixturePrepare(recordIndex:u32) {
 let camPos=vec3f(0.0);let rd=vec3f(0.0);var hit:Hit;
 ${stores}
}
${light}
${compose}
@compute @workgroup_size(64) fn seed(@builtin(global_invocation_id) gid:vec3u) {
 if(gid.x>=arrayLength(&directStageRecords)){return;}
 ${p.fields.map((f,i) => `directStageRecords[gid.x].${f}=bitcast<f32>(${i%2 ? '0x7fc01234u' : '0x42f60000u'});`).join('\n')}
}
@compute @workgroup_size(64) fn expand(@builtin(global_invocation_id) gid:vec3u) {
 if(gid.x>=arrayLength(&directStageRecords)){return;}current=gid.x;
 var failures=0u;
 for(phase=0u;phase<6u;phase++) {
 let mode=u32(inputs[current*88u+phase]);
 let before=directStageRecords[current];
 var hit:Hit;let expected=directStagePrepare(vec3f(0.0),vec3f(0.0),hit);
 fixturePrepare(current);
 ${p.fields.map(f => `if(${owned(f)}) {if(bitcast<u32>(directStageRecords[current].${f})!=bitcast<u32>(expected.${f})){failures++;}}
 else {if(bitcast<u32>(directStageRecords[current].${f})!=bitcast<u32>(before.${f})){failures++;}}`).join('\n')}
 fixtureLight(gid);fixtureCompose(gid);
 let actualColor=composed;let actualRecord=directStageRecords[current];
 directStageRecords[current]=expected;fixtureLight(gid);fixtureCompose(gid);
 if(any(bitcast<vec3u>(actualColor)!=bitcast<vec3u>(composed))){failures++;}
 directStageRecords[current]=actualRecord;
 }
 outputs[current*2u+1u]=vec4f(f32(failures),1.0,1.0,1.0);
}
@compute @workgroup_size(64) fn lighting(@builtin(global_invocation_id) gid:vec3u){}
@compute @workgroup_size(64) fn compose(@builtin(global_invocation_id) gid:vec3u){}
@compute @workgroup_size(64) fn reference(@builtin(global_invocation_id) gid:vec3u){
 if(gid.x>=arrayLength(&directStageRecords)){return;}outputs[gid.x*2u]=vec4f(0.0,1.0,1.0,1.0);
}`;
  return { format:'direct-continuation-probe-v2',input_stride:352,record_stride:816,
    shader,inputs,expected:phases.map(()=>[0,1,1,1]),names:phases.map((_,i)=>`mode-reuse-${i}`),
    phases,omitField,sourceSha256:selected.sourceSha256,shaderSha256:hash(shader),
    baseOwnedNonwaterWords:common.size,fields:p.fields,
    scope:'Ownership and consumer entrypoints only; actual producer stores, lighting/compose entries and Beer helper, finite prepare/light/water-compose stubs. NaN/finite poison and mode reuse, not physical optics, speed or whole-game acceptance.' };
}

if(process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const [root,out,omitField]=process.argv.slice(2);
  if(!root||!out||process.argv.length>5)throw new Error('Usage: direct-base-store-fixture.mjs <root> <fresh.json> [primaryHit.t|modeWater|camPos]');
  const fixture=await buildDirectBaseStoreFixture(root,{omitField:omitField??null});
  writeFileSync(resolve(out),JSON.stringify(fixture),{flag:'wx'});
  console.log(JSON.stringify({cases:fixture.names.length,phases:6,omitField:fixture.omitField,shaderSha256:fixture.shaderSha256}));
}
