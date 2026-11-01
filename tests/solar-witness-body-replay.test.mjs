import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {packSolarWitness,unpackSolarWitness} from '../rhi/solar-witness-packet.mjs';
import {buildSolarWitnessBodyReplay as build,stageSolarWitnessBodyReplay as stage,stageSolarWitnessReplay} from '../tools/solar-witness-body-replay.mjs';

const h=await loadRayTransport('specular'),file='specular-solar-lighting.wgsl';
const graph=h.manifest.buildSpecularTransportWGSL(h.ray,{maxSpheres:32,worldGeometry:true,globalRelief:true,primaryWater:false,
  cloudTransport:false,lineLighting:true});
const original=graph.files[file],candidate=h.window.EngineReliefDirectionalBuilder.applySolarSkyBodyDirectionalGraph(graph,h.builder.functionRange).files[file];
const sha=b=>createHash('sha256').update(b).digest('hex');
function capture(){
  const record=new Uint8Array(384),view=new DataView(record.buffer);
  view.setFloat32(0,1,true);view.setFloat32(16,1,true);view.setFloat32(240,-1,true);
  view.setUint32(224,0x80000000,true);view.setUint32(228,1,true);view.setFloat32(232,-1,true);
  const uniform=new Uint8Array(496);new DataView(uniform.buffer).setFloat32(46*4,1,true);
  return {metadata:{serial:443,source:'full',viewSlot:0,generation:1},width:788,height:559,analysis:{status:'FAIL'},
    witness:{x:346,y:202,resources:{uniform,terrain:new Uint8Array(64),relief:new Uint8Array(128)},
      sources:{baseline:original,candidate},arms:Object.fromEntries(['baseline','candidate'].map(arm=>[arm,
        {record:record.slice(),tile:{x:256,y:0,width:256,height:256},tileIndex:1,recordStride:384,offset:19891968}]))}};
}
const decoded=async input=>unpackSolarWitness(await packSolarWitness(input));

test('both actual captured-source closures preserve exact rd bytes/resources and select only body+integral',async()=>{
  const input=capture(),packet=await decoded(input);
  for(const arm of ['baseline','candidate']){
    const replay=await build(packet,arm);
    assert.deepEqual(replay.directions.subarray(0,12),input.witness.arms[arm].record.subarray(224,236));
    assert.deepEqual(Array.from(replay.directions.subarray(12)),[0,0,0,0]);
    assert.equal(new DataView(replay.directions.buffer).getUint32(0,true),0x80000000);
    assert.equal(new DataView(replay.directions.buffer).getUint32(4,true),1);
    assert.equal(replay.source,input.witness.sources[arm]);assert.equal(replay.outputBytes,32);
    assert.deepEqual(replay.completion,{strideWords:8,offsetWords:7,value:1150959616});
    assert.match(replay.code,/integrateAtmosphereSegment\(rd,bodyHit,false\)/);
    assert.match(replay.code,/vec4f\(bodyHit,1\.0,0\.0,1234\.0\)/);
    assert.doesNotMatch(replay.code,/fn getSkyColor|fn sunVisibilityFromScene|specularStageRecords|@group\(2\)/);
    assert.match(replay.code,new RegExp('let bodyHit='+ (arm==='candidate'?'solarSkyBody_':'')+'intersectGravityBody\\('));
    for(const name of ['terrain','relief'])assert.deepEqual(replay[name],input.witness.resources[name]);
    assert.deepEqual(replay.uniforms,input.witness.resources.uniform);
    assert.match(replay.scope,/not getSkyColor/);
  }
});

test('reject invalid arms, bad ABI/checksums and disabled/surface/nonfinite records',async()=>{
  const good=await decoded(capture());
  for(const arm of ['original','',null,0])await assert.rejects(build(good,arm),/arm/);
  const mutations=[c=>c.witness.arms.baseline.record=new Uint8Array(380),
    c=>new DataView(c.witness.arms.baseline.record.buffer).setFloat32(0,0,true),
    c=>new DataView(c.witness.arms.baseline.record.buffer).setFloat32(16,0,true),
    c=>new DataView(c.witness.arms.baseline.record.buffer).setFloat32(4,1,true),
    c=>new DataView(c.witness.arms.baseline.record.buffer).setFloat32(240,0,true),
    c=>new DataView(c.witness.arms.baseline.record.buffer).setFloat32(240,NaN,true),
    c=>new DataView(c.witness.arms.baseline.record.buffer).setFloat32(224,Infinity,true),
    c=>c.witness.arms.baseline.record.fill(0,224,236),
    c=>new DataView(c.witness.resources.uniform.buffer).setFloat32(46*4,0,true),
    c=>c.witness.arms.baseline.offset=384,c=>c.witness.arms.baseline.recordStride=1024,
    c=>c.witness.arms.baseline.tileIndex=-1];
  for(const mutate of mutations){const c=capture();mutate(c);await assert.rejects(async()=>build(await decoded(c),'baseline'));}
  const bad=await decoded(capture());bad.sections.uniform[0]^=1;
  await assert.rejects(build(bad,'baseline'),/integrity/);
});

test('miss precedes unshaded/emission handling; surface never masquerades as SKY',async()=>{
  const input=capture(),view=new DataView(input.witness.arms.baseline.record.buffer);
  view.setFloat32(336,0,true);view.setFloat32(292,100,true);
  assert.equal((await build(await decoded(input),'baseline')).count,1);
  view.setFloat32(240,.005,true);
  await assert.rejects(build(await decoded(input),'baseline'),/surface/);
});

test('source caller/bias/integrator/dry-entry mutations rejected without regenerating shader',async()=>{
  const mutations=[s=>s.replace('let bodyBlockRay = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);',
    'let bodyBlockRay = intersectGravityBody(uCamPos(), rd);'),
    s=>s.replace('const SURFACE_RAY_BIAS = 2.0;','const SURFACE_RAY_BIAS = 3.0;'),
    s=>s.replace('specularSolarLight(leaf, false)','specularSolarLight(leaf, true)'),
    s=>s.replace('fn integrateAtmosphereSegment(','fn alteredIntegral('),
    s=>s+'\n@group(3) @binding(8) var<storage,read> collision:array<f32>;'];
  for(const mutate of mutations){const c=capture();c.witness.sources.baseline=mutate(original);
    await assert.rejects(build(await decoded(c),'baseline'));}
  const wrong=capture();wrong.witness.sources.candidate=original;
  await assert.rejects(build(await decoded(wrong),'candidate'),/caller drift/);
});

test('snapshot before first await prevents section/source/metadata mutation',async()=>{
  const packet=await decoded(capture()),expected=packet.sections['baseline-record'].slice(224,236);
  const pending=build(packet,'baseline');
  for(const section of Object.values(packet.sections))section.fill(0);
  packet.header.metadata.serial=999;packet.header.pixel.x=0;
  const replay=await pending;assert.deepEqual(replay.directions.subarray(0,12),expected);
  assert.equal(replay.header.metadata.serial,443);assert.equal(replay.header.pixel.x,346);assert.equal(replay.source,original);
});

test('fresh CLI-compatible staging binds exact source/resources and refuses existing destination',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'air-solar-witness-replay-'));
  try{
    const input=join(dir,'capture.airsolar'),out=join(dir,'new-fixture'),packet=await packSolarWitness(capture());await writeFile(input,packet);
    const receipt=await stage(input,out,'candidate'),fixtureBytes=await readFile(join(out,'fixture.json'));
    const fixture=JSON.parse(fixtureBytes);
    assert.equal(receipt.captureSHA256,sha(packet));assert.equal(receipt.fixtureSHA256,sha(fixtureBytes));
    assert.deepEqual(fixture.groups.map(group=>group.map(e=>e.binding)),[[0,16,18],[],[],[0,1]]);
    assert.deepEqual(fixture.dispatch,[1,1,1]);assert.equal(fixture.outputBytes,32);assert.equal('comparisonCode'in fixture,false);
    assert.equal(receipt.sourceSHA256,sha(await readFile(join(out,'captured-solar.wgsl'))));
    for(const name of ['uniform','terrain','relief','directions'])assert.equal(receipt.inputSHA256[name],sha(await readFile(join(out,name+'.bin'))));
    await assert.rejects(stage(input,out,'candidate'),/EEXIST/);
  }finally{await rm(dir,{recursive:true,force:true});}
});

const fallback=fileURLToPath(new URL('../../../../native/target/debug/wgsl-validate.exe',import.meta.url));
const validator=process.env.AIR_WGSL_VALIDATOR||(existsSync(fallback)?fallback:null);
test('actual Naga body/integral closures for both captured arms, not GPU execution',{skip:!validator},async()=>{
  const packet=await decoded(capture());
  for(const arm of ['baseline','candidate']){
    const replay=await build(packet,arm),r=spawnSync(validator,[],{input:replay.code,encoding:'utf8',windowsHide:true,timeout:30000});
    assert.ifError(r.error);assert.equal(r.status,0,r.stdout+r.stderr);
  }
});

const actualCapture=process.env.AIR_SOLAR_PIXEL_WITNESS||fileURLToPath(new URL('../docs/evidence/solar-pixel-witness-2026-11-01/capture.airsolar.gz',import.meta.url));

test('shared staging rejects replay/capture provenance mismatch before creating outputs',async()=>{
  const stored=await packSolarWitness(capture()),dir=await mkdtemp(join(tmpdir(),'air-solar-provenance-'));
  try{
    for(const key of ['uniforms','record','directions','source']){
      const replay=await build(await unpackSolarWitness(stored),'baseline');
      if(key==='source')replay.source+='\n';else replay[key][0]^=1;
      const out=join(dir,key);await assert.rejects(stageSolarWitnessReplay(replay,stored,out),/provenance mismatch/);
      assert.equal(existsSync(out),false);
    }
  }finally{await rm(dir,{recursive:true,force:true});}
});
test('optional serial232 HDR-failure artifact: exact eligible SKY record and captured-source closure',{
  skip:!existsSync(actualCapture),
},async()=>{
  const raw=await readFile(actualCapture);
  const stored=new Uint8Array(actualCapture.endsWith('.gz')?gunzipSync(raw,{maxOutputLength:72*1024*1024}):raw);
  assert.equal(stored.length,21988963);
  assert.equal(sha(stored),'860b304c4b7cbe91f35326d9c7383e06fd42a0e094e2a9421b231f2418ca56d6');
  const packet=await unpackSolarWitness(stored);
  assert.equal(packet.header.metadata.serial,232);assert.deepEqual(packet.header.pixel,{x:346,y:202});
  assert.deepEqual(packet.sections['baseline-record'],packet.sections['candidate-record']);
  assert.equal(sha(packet.sections['baseline-record']),'0c39bf352a2841035b7c7c24f28983d880fedf5daf810153bbe1729c31d3b40f');
  const fields=new DataView(packet.sections['baseline-record'].buffer);
  assert.deepEqual([0,16,240,336,368,372,376].map(offset=>fields.getFloat32(offset,true)),[1,1,-1,1,0,0,0]);
  for(const arm of ['baseline','candidate']){
    const replay=await build(packet,arm),direction=new DataView(replay.directions.buffer);
    assert.deepEqual([0,4,8,12].map(offset=>direction.getUint32(offset,true)),[3166138560,1064000094,3200851521,0]);
    assert.equal(sha(replay.uniforms),'c60540e324afd1fcdfe0c65856afd55a87d429133b425947f65995a1503cb2c2');
    assert.equal(sha(replay.terrain),'e9f02943625be56c429642750bdc92a1936eb571954ed0a6f5b7ffd8889a8b2f');
    assert.equal(sha(replay.relief),'519d28be7a3c31e33187fc7bc103aa76b52ce3f398157f6a0c8a71ea8189251b');
    assert.equal(replay.source,new TextDecoder().decode(packet.sections[arm+'-wgsl']));
    assert.equal(sha(replay.code),arm==='baseline'?'815677fcd3f88380b4a89a5b443a22208115be0217b911202dd95ec19f3ef656'
      :'ea3ee2b0fca83f26fd5c984e39701e273aec11c8efcc3e4d3dfb52658e0a8ab0');
  }
});
