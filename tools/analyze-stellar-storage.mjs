import assert from 'node:assert/strict';
import {readFile,readdir,mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {WIDTH,selectedFixture,seedWGSL,stageWGSL,half,halfRTZ,halfNeighbors,halfNearestUp,
  decodeHalf,cpuReferences,display,functionText} from './helpers/stellar-storage-fixture.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const maxError = (a,b) => Math.max(...a.map((v,i)=>Math.abs(v-b[i])));
export function authenticateHalf(bytes, expanded) {
  assert.equal(bytes.length,WIDTH*8);
  assert.equal(expanded.length,WIDTH*4);
  const decoded=Array.from({length:WIDTH*4},(_,i)=>decodeHalf(bytes.readUInt16LE(i*2)));
  assert.ok(decoded.every(Number.isFinite));
  assert.deepEqual(expanded,decoded,'Raw half bytes must exactly equal expanded textureLoad readback');
  return decoded;
}

export async function analyzeCapture(directory) {
  const root=resolve(directory),artifacts={};
  async function read(name) {const bytes=await readFile(join(root,name));artifacts[name]={bytes:bytes.length,sha256:sha(bytes)};return bytes;}
  const original=JSON.parse(await read('report.json')),identity=JSON.parse(await read('source-identity.json'));
  assert.equal(original.passed,false,'Retain the original failed CPU-reference gate');
  assert.equal(original.errors.length,1);
  assert.match(original.errors[0],/AssertionError.*Actual path must agree with a declared preservation\/FTZ reference/s);
  assert.equal(original.width,WIDTH);assert.deepEqual(original.exposures,[1,160]);
  assert.equal(original.destroyedResources,32);
  const fixture=await selectedFixture(original.selected);
  assert.equal(identity.revision,'radiometric-v2');assert.deepEqual(identity.hashes,fixture.hashes,'No source repinning');
  assert.equal((await read('seed.wgsl')).toString(),seedWGSL(fixture));
  for(const name of (await readdir(root)).filter(name=>name.endsWith('-compilation.json'))) {
    const messages=JSON.parse(await read(name));assert.ok(messages.every(m=>m.type!=='error'),name);
  }
  const f32={};
  for(const name of ['f32-raw','directions','half-stored','half-copied','half-filtered',
    'half-exposed-1','half-exposed-160','half-display-1','half-display-160','f32-display-1','f32-display-160']) {
    const bytes=await read(name+'.f32.bin');assert.equal(bytes.length,WIDTH*16);
    f32[name]=Array.from({length:WIDTH*4},(_,i)=>bytes.readFloatLE(i*4));
    assert.ok(f32[name].every(Number.isFinite),name+' finite');
  }
  for(let p=0;p<WIDTH;p++) {
    assert.equal(f32.directions[p*4+3],1);
    assert.ok(Math.abs(Math.hypot(...f32.directions.slice(p*4,p*4+3))-1)<1e-5);
    const rgb=f32['f32-raw'].slice(p*4,p*4+3);
    if(p%2)assert.deepEqual(rgb,[0,0,0]);else assert.ok(rgb.every(v=>v>1e-6));
  }
  for(const name of ['half-stored','half-copied','half-filtered','half-exposed-1','half-exposed-160']) {
    authenticateHalf(await read(name+'.f16.bin'),f32[name]);
  }
  const stages={};
  function stage(name,inputs,mode) {
    const actual=f32[name];assert.equal(inputs.length,actual.length);
    const rgb=actual.filter((_,i)=>i%4!==3);
    const stats={exactRTZ:0,exactRNE:0,exactNearestUp:0,neighborValid:0,nonzeroRGB:rgb.filter(v=>v>0).length,
      nonzeroSubnormalRGB:rgb.filter(v=>v>0&&v<2**-14).length,totalRGB:rgb.reduce((a,b)=>a+b,0)};
    assert.ok(stats.nonzeroRGB>0,name+' must retain stellar energy');
    for(let i=0;i<actual.length;i++) {
      assert.ok(halfNeighbors(inputs[i]).includes(actual[i]),name+' must be a neighboring quantization');stats.neighborValid++;
      if(actual[i]===halfRTZ(inputs[i]))stats.exactRTZ++;
      if(actual[i]===half(inputs[i]))stats.exactRNE++;
      if(actual[i]===halfNearestUp(inputs[i]))stats.exactNearestUp++;
      assert.equal(actual[i],mode==='rtz'?halfRTZ(inputs[i]):halfNearestUp(inputs[i]),name+' declared stage model');
    }
    stages[name]=stats;
  }
  stage('half-stored',f32['f32-raw'],'rtz');
  stage('half-copied',f32['half-stored'],'rtz');
  const interpolate=values=>values.map((v,i)=>.75*v+.25*values[Math.min(Math.floor(i/4)+1,WIDTH-1)*4+i%4]);
  stage('half-filtered',interpolate(f32['half-copied']),'nearest-up');
  const visibility={};
  for(const exposure of [1,160]) {
    for(const [name,mode,tone] of [['expose-'+exposure,'expose',false],['half-exposed-'+exposure,'read',false],
      ['half-display-'+exposure,'read',true]]) {
      assert.equal((await read(name+'.wgsl')).toString(),stageWGSL(mode,tone?fixture.display:'',exposure));
    }
    const controlSource=(await read('f32-control-'+exposure+'.wgsl')).toString();
    assert.equal(functionText(controlSource,'displayTransfer'),fixture.display);
    assert.equal(controlSource,`${fixture.display}
@group(0) @binding(0) var<storage,read> raw:array<vec4f>;
@group(0) @binding(1) var<storage,read_write> result:array<vec4f>;
@compute @workgroup_size(32) fn main(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=32u){return;}
 let color=(raw[id.x].rgb*0.75+raw[min(id.x+1u,31u)].rgb*0.25)*${exposure}.0;
 result[id.x]=vec4f(displayTransfer(color),1.0);
}`);
    stage('half-exposed-'+exposure,f32['half-filtered'].map((v,i)=>i%4===3?1:Math.fround(v*exposure)),'rtz');
    const actual=f32['half-display-'+exposure],control=f32['f32-display-'+exposure];
    const expectedDisplay=f32['half-exposed-'+exposure].map((v,i)=>i%4===3?1:display(v));
    assert.ok(maxError(actual,expectedDisplay)<2e-6,'Unchanged F32/display arithmetic allowance');
    const expectedControl=interpolate(f32['f32-raw']).map((v,i)=>i%4===3?1:display(v*exposure));
    assert.ok(maxError(control,expectedControl)<2e-6);
    const references={rne:cpuReferences(f32['f32-raw'],exposure),ftz:cpuReferences(f32['f32-raw'],exposure,true),
      rtz:cpuReferences(f32['f32-raw'],exposure,false,'rtz'),
      rtzStoresNearestUpFilter:cpuReferences(f32['f32-raw'],exposure,false,'rtz','nearest-up')};
    assert.deepEqual(references.rtzStoresNearestUpFilter.exposed,f32['half-exposed-'+exposure]);
    const rgb=actual.filter((_,i)=>i%4!==3),bytes=rgb.map(v=>Math.round(v*255));
    assert.equal(actual.at(-4),0);assert.equal(actual.at(-3),0);assert.equal(actual.at(-2),0);
    visibility[exposure]={maxDisplay:Math.max(...rgb),max8bit:Math.max(...bytes),
      nonzero8bitRGB:bytes.filter(v=>v>0).length,nonzeroLinearRGB:rgb.filter(v=>v>0).length,
      f32MaxError:maxError(actual,control),referenceMaxErrors:Object.fromEntries(Object.entries(references).map(([key,value])=>[key,maxError(actual,value.display)]))};
  }
  for(const [name,mode] of [['copy','copy'],['filter','filter'],['half-stored','read'],['half-copied','read'],['half-filtered','read']]) {
    assert.equal((await read(name+'.wgsl')).toString(),stageWGSL(mode));
  }
  // Authenticate, but never rewrite, the original failed RNE/FTZ expectations.
  for(const exposure of [1,160]) {
    const old=JSON.parse(await read('cpu-references-'+exposure+'.json'));
    assert.deepEqual(old,{preserve:cpuReferences(f32['f32-raw'],exposure),ftz:cpuReferences(f32['f32-raw'],exposure,true)});
  }
  return {schema:1,scope:original.scope,adapter:original.adapter,sourceIdentity:identity,artifacts,
    originalReportPassed:original.passed,originalReportErrors:original.errors,destroyedResources:original.destroyedResources,
    offlineAuthenticationPassed:true,stages,visibility,
    conclusion:'This 3060 Ti/D3D12 capture preserves subnormal stellar energy. Stores match RTZ; filtering matches nearest with upward ties. Not full-game visibility or portable rounding proof.'};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  const [input,destination]=process.argv.slice(2);
  if(!input||!destination)throw Error('Usage: node tools/analyze-stellar-storage.mjs <capture-directory> <fresh-analysis-directory>');
  const report=await analyzeCapture(input);await mkdir(resolve(destination));
  await writeFile(join(resolve(destination),'report.json'),JSON.stringify(report,null,2),{flag:'wx'});
  console.log(JSON.stringify({passed:report.offlineAuthenticationPassed,stages:report.stages,visibility:report.visibility}));
}
