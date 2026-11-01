import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {unpackSolarWitness} from '../rhi/solar-witness-packet.mjs';

const NAMES=['uniform','terrain','relief','baseline-record','baseline-wgsl','candidate-record','candidate-wgsl'];
const LIMIT=72*1024*1024,ENTRY='solarWitnessBodyReplayMain';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const own=(object,key)=>{
  const d=object&&Object.getOwnPropertyDescriptor(object,key);
  if(!d||!Object.hasOwn(d,'value'))throw TypeError('Own replay data required: '+key);
  return d.value;
};
function json(value,depth=0,budget={n:0}){
  if(depth>16||++budget.n>8192)throw RangeError('Replay metadata budget');
  if(value===null||typeof value==='boolean'||typeof value==='string')return value;
  if(typeof value==='number'&&Number.isFinite(value))return value;
  if(!value||typeof value!=='object')throw TypeError('Replay JSON metadata');
  if(Array.isArray(value)){
    if(value.length>4096)throw RangeError('Replay array budget');
    return Array.from({length:value.length},(_,i)=>json(own(value,String(i)),depth+1,budget));
  }
  const result=Object.create(null);
  for(const key of Reflect.ownKeys(value)){
    if(typeof key!=='string'||['__proto__','prototype','constructor'].includes(key))throw TypeError('Replay metadata key');
    result[key]=json(own(value,key),depth+1,budget);
  }
  return result;
}
function snapshot(decoded){
  const header=json(own(decoded,'header')),input=own(decoded,'sections'),sections={};let total=0;
  if(header.version!==1||!Array.isArray(header.sections)||header.sections.length!==7)throw TypeError('Decoded AIRSOL01 required');
  for(let i=0;i<NAMES.length;i++){
    const name=NAMES[i],bytes=own(input,name),entry=header.sections[i];
    if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>LIMIT)throw TypeError('Replay section: '+name);
    try{Object.getOwnPropertyDescriptor(ArrayBuffer.prototype,'byteLength').get.call(bytes.buffer);}catch{throw TypeError('Shared replay bytes');}
    total+=bytes.length;if(total>LIMIT)throw RangeError('Replay payload budget');
    sections[name]=new Uint8Array(bytes);
    if(entry.name!==name||entry.length!==bytes.length||entry.sha256!==sha(sections[name]))throw Error('Decoded replay section integrity: '+name);
  }
  if(sections.uniform.length!==496||sections.terrain.length%4||sections.relief.length%4
    ||sections.terrain.length<4||sections.relief.length<64||sections['baseline-record'].length!==384||sections['candidate-record'].length!==384
    ||sections['baseline-wgsl'].length>2*1024*1024||sections['candidate-wgsl'].length>2*1024*1024)throw RangeError('Replay resource/record ABI');
  return {header,sections};
}
function pin(selector,source,name,expected){
  const r=selector.functionRange(source,name);let value=2166136261;
  for(const ch of r.text)value=Math.imul(value^ch.charCodeAt(0),16777619)>>>0;
  if(value!==expected)throw Error('Captured Solar policy drift: '+name);return r;
}

/** One eligible captured dry SKY record; BODY + INTEGRAL ONLY, not getSkyColor,
 * full Solar, cost or FPS. Exact 12 direction bytes are retained, never normalized.
 * Inputs and header are owned before the first await. Reuses captured shader
 * bodies, not a regenerated/transformed shader or invented missing scene data.
 */
export async function buildSolarWitnessBodyReplay(decoded,arm='baseline'){
  if(!['baseline','candidate'].includes(arm))throw TypeError('Replay arm baseline/candidate');
  const {header,sections}=snapshot(decoded),record=sections[arm+'-record'];
  const floats=new DataView(record.buffer,record.byteOffset,record.byteLength),f=offset=>floats.getFloat32(offset,true);
  const flags=[f(0),f(4),f(16)];
  if(!flags.every(n=>Number.isFinite(n)&&n>=0&&n<=1)||flags[0]<.5||flags[2]<.5||flags[1]>.5)throw Error('Record is disabled/nonSpecular/pass-through');
  if(!Number.isFinite(f(240)))throw Error('Nonfinite leaf hit distance');
  // Production dry branch checks miss before useShaded/emission. Do not turn
  // unshaded or emissive SURFACE leaves into a sky workload.
  if(!(f(240)<0))throw Error('Captured leaf is surface, not SKY');
  const rd=[f(224),f(228),f(232)];
  if(!rd.every(Number.isFinite)||!(Math.hypot(...rd)>1e-12))throw Error('Nonfinite/zero captured SKY direction');
  const directions=new Uint8Array(16);directions.set(record.subarray(224,236));
  const metadata=header.arms?.[arm],tile=metadata?.tile,pixel=header.pixel;
  if(!tile||!pixel||![pixel.x,pixel.y,tile.x,tile.y,tile.width,tile.height].every(Number.isSafeInteger)
    ||tile.width<1||tile.height<1||tile.x<0||tile.y<0||pixel.x<tile.x||pixel.x>=tile.x+tile.width||pixel.y<tile.y||pixel.y>=tile.y+tile.height
    ||metadata.recordStride!==384||!Number.isSafeInteger(metadata.tileIndex)||metadata.tileIndex<0
    ||metadata.offset!==384*((pixel.y-tile.y)*tile.width+pixel.x-tile.x))throw Error('Incoherent witness pixel/tile/stride');
  const source=new TextDecoder('utf-8',{fatal:true}).decode(sections[arm+'-wgsl']);
  const context={window:{}};vm.createContext(context);
  vm.runInContext(await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),context);
  const selector=context.window.EngineWgslModuleSelector;
  if(new RegExp('\\b'+ENTRY+'\\b|@group\\s*\\(\\s*3\\s*\\)').test(selector.maskStageComments(source)))throw Error('Replay source/binding collision');
  const solar=pin(selector,source,'specularSolarLight',0x06276d98);
  const main=selector.functionRange(source,'specularMain');
  if(!main.text.includes('specularSolarLight(leaf, false)')||main.text.includes('specularSolarLight(leaf, true)'))throw Error('Captured compact dry Solar call required');
  if(!solar.text.includes('if (leaf.hit.t < 0.0) { return getSkyColor(leaf.rd); }'))throw Error('Captured SKY branch drift');
  const variant=Object.hasOwn(header.metadata??{},'variant')?header.metadata.variant:'scoped-sky';
  if(!['scoped-sky','parent-grazing'].includes(variant))throw Error('Unknown captured Solar variant');
  const body=arm==='candidate'&&variant==='scoped-sky'?'solarSkyBody_intersectGravityBody':'intersectGravityBody';
  if(arm==='baseline'){
    pin(selector,source,'globalReliefTraceSample',0xca82fedf);
    pin(selector,source,'globalReliefPointLocalTrace',0x4a256062);
  }
  if(arm==='candidate'&&variant==='parent-grazing'){
    pin(selector,source,'parentERPDirectionalTrace',0x20b975e0);
    pin(selector,source,'globalReliefTraceSample',0xbf21c50d);
    pin(selector,source,'globalReliefPointLocalTrace',0x4a256062);
  }
  const call='  let bodyBlockRay = '+body+'(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);';
  const sky=selector.functionRange(source,'getSkyColorInternal').text;
  if(sky.split(call).length!==2)throw Error('Captured camera body caller drift');
  const canonicalSky=sky.replace(call,'  let bodyBlockRay = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);');
  pin(selector,canonicalSky,'getSkyColorInternal',0x8fd33308);
  selector.functionRange(source,body);
  pin(selector,source,'integrateAtmosphereSegment',0xc937d669);
  if(source.split('const SURFACE_RAY_BIAS = 2.0;').length!==2)throw Error('Captured surface bias drift');
  const frames=[...selector.maskStageComments(source).matchAll(/\bstruct\s+FrameUniforms\s*\{([^{}]*)\}/g)];
  if(frames.length!==1)throw Error('Captured uniform declaration drift');
  const fields=frames[0][1].split(',').map(v=>v.trim()).filter(Boolean).map(v=>/^([A-Za-z_]\w*)\s*:\s*vec4f$/.exec(v));
  const index=fields.findIndex(v=>v?.[1]==='atmosphereParams');
  if(fields.length!==31||fields.some(v=>!v)||index<0)throw Error('Captured FrameUniforms496 layout required');
  const u=new DataView(sections.uniform.buffer);
  for(let i=0;i<124;i++)if(!Number.isFinite(u.getFloat32(i*4,true)))throw Error('Nonfinite captured uniform');
  if(u.getFloat32(index*16+8,true)<.5)throw Error('Captured SKY atmosphere integral disabled');
  const entry=`
@group(3) @binding(0) var<storage,read> solarWitnessDirections:array<vec4f>;
@group(3) @binding(1) var<storage,read_write> solarWitnessOutput:array<vec4f>;
@compute @workgroup_size(32)
fn ${ENTRY}(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=arrayLength(&solarWitnessDirections)){return;}
 let rd=solarWitnessDirections[id.x].xyz;
 let up=normalize(uCamPos()-uBodyCenter());
 let bodyHit=${body}(uCamPos()+up*SURFACE_RAY_BIAS,rd);
 let atmosphere=integrateAtmosphereSegment(rd,bodyHit,false);
 solarWitnessOutput[id.x*2u]=atmosphere;
 solarWitnessOutput[id.x*2u+1u]=vec4f(bodyHit,1.0,0.0,1234.0);
}`;
  let code=selector.selectStageModuleSource(source+entry,ENTRY);
  // The shared selector prunes functions, not unused global resources. Remove
  // only declarations whose identifier has no other use in the selected module;
  // never fabricate a binding or remove an accessed, unavailable resource.
  const masked=selector.maskStageComments(code);
  const declarations=[...masked.matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)\s*var(?:<[^>]+>)?\s+([A-Za-z_]\w*)\s*:[^;]+;/g)];
  let uses=masked;
  for(const m of [...declarations].reverse())uses=uses.slice(0,m.index)+uses.slice(m.index+m[0].length);
  for(const m of [...declarations].reverse())if(!new RegExp('\\b'+m[3]+'\\b').test(uses)){
    code=code.slice(0,m.index)+code.slice(m.index+m[0].length);
  }
  const bindings=[...selector.maskStageComments(code).matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)/g)].map(m=>m[1]+':'+m[2]).sort();
  if(JSON.stringify(bindings)!==JSON.stringify(['0:0','0:16','0:18','3:0','3:1']))throw Error('Replay closure requires unsupported/missing resources');
  return {code,source,arm,variant,bodyFunction:body,entryPoint:ENTRY,count:1,directions,uniforms:sections.uniform,terrain:sections.terrain,relief:sections.relief,
    record,header,dispatch:[1,1,1],outputBytes:32,completion:{strideWords:8,offsetWords:7,value:1150959616},
    scope:'Captured eligible dry SKY initial camera-body query + complete canonical atmosphere integral ONLY; not getSkyColor, complete Solar, frame equivalence, cost or FPS.'};
}

export async function stageSolarWitnessBodyReplay(input,destination,arm='baseline'){
  const stored=await readFile(resolve(input));if(stored.length>LIMIT+256*1024+12)throw RangeError('AIRSOL input budget');
  const replay=await buildSolarWitnessBodyReplay(await unpackSolarWitness(new Uint8Array(stored)),arm);
  return stageSolarWitnessReplay(replay,stored,destination);
}

export async function stageSolarWitnessReplay(replay,stored,destination){
  // Both replay builders return validated data. Own it before asynchronous I/O
  // so later caller mutation cannot publish bytes with a different receipt.
  replay={...replay,header:JSON.parse(JSON.stringify(replay.header)),
    ...Object.fromEntries(['uniforms','terrain','relief','directions','record'].map(name=>[name,replay[name].slice()]))};
  stored=new Uint8Array(stored);
  const packet=await unpackSolarWitness(stored);
  const same=(a,b)=>a instanceof Uint8Array&&b instanceof Uint8Array&&a.length===b.length&&a.every((v,i)=>v===b[i]);
  if(!['baseline','candidate'].includes(replay.arm)
    ||JSON.stringify(replay.header)!==JSON.stringify(packet.header)
    ||replay.source!==new TextDecoder('utf-8',{fatal:true}).decode(packet.sections[replay.arm+'-wgsl'])
    ||!same(replay.uniforms,packet.sections.uniform)||!same(replay.terrain,packet.sections.terrain)
    ||!same(replay.relief,packet.sections.relief)||!same(replay.record,packet.sections[replay.arm+'-record'])
    ||replay.directions.length!==16||!same(replay.directions.subarray(0,12),replay.record.subarray(224,236))
    ||replay.directions.subarray(12).some(v=>v!==0))throw Error('Replay/capture provenance mismatch');
  const out=resolve(destination);await mkdir(out); // Existing destination is always rejected.
  const inputs={uniform:replay.uniforms,terrain:replay.terrain,relief:replay.relief,directions:replay.directions};
  const fixture={schema:1,entryPoint:replay.entryPoint,code:replay.code,
    buffers:Object.entries(inputs).map(([id])=>({id,path:id+'.bin',kind:id==='uniform'?'uniform':'storage'}))
      .concat({id:'output',size:32,kind:'storage'}),
    groups:[[{binding:0,buffer:'uniform'},{binding:16,buffer:'terrain'},{binding:18,buffer:'relief'}],[],[],
      [{binding:0,buffer:'directions'},{binding:1,buffer:'output'}]],
    dispatch:replay.dispatch,output:'output',outputBytes:32,completion:replay.completion};
  const fixtureBytes=JSON.stringify(fixture);
  for(const [name,bytes] of Object.entries(inputs))await writeFile(join(out,name+'.bin'),bytes,{flag:'wx'});
  await writeFile(join(out,'captured-solar.wgsl'),replay.source,{flag:'wx'});
  await writeFile(join(out,'record.bin'),replay.record,{flag:'wx'});
  await writeFile(join(out,'fixture.json'),fixtureBytes,{flag:'wx'});
  const receipt={schema:1,arm:replay.arm,scope:replay.scope,count:1,captureSHA256:sha(stored),fixtureSHA256:sha(fixtureBytes),
    codeSHA256:sha(replay.code),sourceSHA256:sha(replay.source),recordSHA256:sha(replay.record),
    inputSHA256:Object.fromEntries(Object.entries(inputs).map(([name,bytes])=>[name,sha(bytes)])),
    pixel:replay.header.pixel,armMetadata:replay.header.arms[replay.arm],captureMetadata:replay.header.metadata};
  if(replay.derivedSource){
    await writeFile(join(out,'derived-solar.wgsl'),replay.derivedSource,{flag:'wx'});
    receipt.derivedSourceSHA256=sha(replay.derivedSource);
    receipt.variant=replay.variant;
  }
  await writeFile(join(out,'receipt.json'),JSON.stringify(receipt,null,2),{flag:'wx'});return receipt;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const [input,destination,arm='baseline',...extra]=process.argv.slice(2);
  if(!input||!destination||extra.length)throw Error('Usage: solar-witness-body-replay.mjs input.airsolar NEW-outdir [baseline|candidate]');
  console.log(JSON.stringify(await stageSolarWitnessBodyReplay(input,destination,arm)));
}
