import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {assembleBodyQueryModule} from '../../shaders/webgpu/body-query-stage.mjs';
import {createReliefRootContinuationWGSL} from '../../shaders/webgpu/relief-root-continuation.mjs';
import {readConformingDepthEvidence} from '../pack-conforming-depth-evidence.mjs';

export const CONFORMING_ROOT_WITNESS_ABI=Object.freeze({count:8,inputBytes:16,resultBytes:144,deadlineMs:90000});
const sha=b=>createHash('sha256').update(b).digest('hex');
const SOURCE_SHA='e0e6b70d2c86fd7358011af67d8743b38e2026dc0e21cf4d918af30cef726a32';
export function loadConformingDepthRootWitnessFixture(){
  const zip=readFileSync(new URL('../../docs/evidence/conforming-depth-20261116.zip',import.meta.url));
  assert.equal(sha(zip),'d01bdfea26f5ef6858de947b12596f4407047b53b63c92df853fefa43dd0a82b');
  const archive=readConformingDepthEvidence(zip),files=archive.files;
  const receiptBytes=readFileSync(new URL('../../docs/evidence/conforming-depth-field-witnesses-20261116.json',import.meta.url));
  assert.equal(sha(receiptBytes),'31a97f2ae94755e735f2cabf35e524baf6ccac07bcf0ea6bad941e0558cb98ec');
  const receipt=JSON.parse(receiptBytes);assert.equal(receipt.records.length,8);
  assert.equal(receipt.packetSHA256,archive.replay.analysis.identity.packetSHA256);
  assert.equal(receipt.masked124FrameSHA256,archive.replay.analysis.identity.masked124FrameSHA256);
  const inputs=Buffer.alloc(8*16),seen=new Set();
  const records=receipt.records.map((r,i)=>{
    assert.ok(Number.isInteger(r.x)&&r.x>=0&&r.x<512&&Number.isInteger(r.y)&&r.y>=0&&r.y<320);
    assert.equal(r.index,r.y*512+r.x);assert.ok(!seen.has(r.index));seen.add(r.index);
    const depths={};
    for(const role of ['canonical','candidate']){
      const b=files['probe/primary-'+role+'-hit0.bin'],offset=r.y*8192+r.x*16+12;
      const t=b.readFloatLE(offset);assert.equal(t,r.roles[role].distance);assert.ok(Number.isFinite(t));
      depths[role]=t;inputs.writeUInt32LE(b.readUInt32LE(offset),i*16+(role==='canonical'?8:12));
    }
    inputs.writeUInt32LE(r.x,i*16);inputs.writeUInt32LE(r.y,i*16+4);
    return {index:r.index,x:r.x,y:r.y,reason:r.reason,...depths};
  });
  assert.equal(records.filter(r=>r.canonical>=0).length,4);assert.ok(records.every(r=>r.candidate>=0));
  return {source:files['probe/seeded-actual-primary.wgsl'].toString('utf8'),uniform:Buffer.from(files['probe/seeded-view-uniforms.bin']),
    field:Buffer.from(files['probe/global-relief.bin']),inputs,records,receiptBytes,
    provenance:{archiveSHA256:sha(zip),fieldWitnessSHA256:sha(receiptBytes),sourceSHA256:SOURCE_SHA,
      packetSHA256:receipt.packetSHA256,masked124FrameSHA256:receipt.masked124FrameSHA256}};
}

export function createConformingDepthRootWitnessPrograms(source,selector,contracts){
  assert.equal(sha(source),SOURCE_SHA,'Exact archived production primary source required');
  assert.equal(typeof selector?.functionRange,'function');assert.ok(contracts?.sceneLayout&&contracts.layouts?.primary);
  const root=selector.functionRange(source,'intersectGlobalReliefDistance').text;
  assert.ok(root.includes('let stepLimit = select(GLOBAL_RELIEF_MAX_STEPS, 1024, globalRelief[0] >= 3.0);'));
  assert.ok(selector.functionRange(source,'intersectGravityBodyHit').text.includes('intersectGlobalRelief(ro, rd, 0.01, 1.0e12)'));
  const continued=createReliefRootContinuationWGSL(source,selector.functionRange);
  const io=`
struct RootWitnessInput { pixel:vec2u,canonical:f32,candidate:f32, }
struct RootWitnessOutput { ro:vec4f,rd:vec4f,values:vec4f,
 stateOrigin:vec4f,stateDirection:vec4f,interval:vec4f,trace:vec4f,cursor:vec4f,control:vec4u, }
@group(3) @binding(0) var<storage,read> rootWitnessInputs:array<RootWitnessInput>;
@group(3) @binding(1) var<storage,read_write> rootWitnessOutputs:array<RootWitnessOutput>;
`;
  const calculations={
    scalar:`let t=intersectGlobalReliefDistance(ro,rd,0.01,1.0e12);
  rootWitnessOutputs[i]=RootWitnessOutput(vec4f(ro,0.01),vec4f(rd,1.0e12),vec4f(t,0.0,0.0,0.0),
    vec4f(0.0),vec4f(0.0),vec4f(0.0),vec4f(0.0),vec4f(0.0),vec4u(0u));`,
    seed:`let s=seedReliefRoot(ro,rd,0.01,1.0e12,7u,11u);
  rootWitnessOutputs[i]=RootWitnessOutput(vec4f(ro,0.01),vec4f(rd,1.0e12),vec4f(s.cursor.z,0.0,0.0,0.0),
    s.rayOrigin,s.rayDirection,s.interval,s.trace,s.cursor,s.control);`,
    field:`var fc=0.0;var fs=0.0;
  if(input.canonical>=0.0){fc=globalReliefField(ro+rd*input.canonical);}
  if(input.candidate>=0.0){fs=globalReliefField(ro+rd*input.candidate);}
  rootWitnessOutputs[i]=RootWitnessOutput(vec4f(ro,0.01),vec4f(rd,1.0e12),vec4f(input.canonical,fc,input.candidate,fs),
    vec4f(0.0),vec4f(0.0),vec4f(0.0),vec4f(0.0),vec4f(0.0),vec4u(select(0u,1u,input.canonical>=0.0),select(0u,1u,input.candidate>=0.0),0u,0u));`
  };
  const programs={};
  for(const [kind,calculation]of Object.entries(calculations)){
    const entryPoint='rootWitness'+kind[0].toUpperCase()+kind.slice(1)+'Main';
    const entry=io+`@compute @workgroup_size(8) fn ${entryPoint}(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;if(i>=8u||i>=arrayLength(&rootWitnessInputs)||i>=arrayLength(&rootWitnessOutputs)){return;}
  let input=rootWitnessInputs[i];let ro=uCamPos();
  let rd=proCameraRay(proScreenUv(vec2i(input.pixel),vec2u(uResolution())),vec2f(0.0),0.0);
  ${calculation}
}`;
    const p=assembleBodyQueryModule(kind==='seed'?continued:source,selector,
      [{entries:contracts.sceneLayout},{entries:contracts.layouts.primary},{entries:[]}],entry,entryPoint,
      [{binding:0,visibility:4,buffer:{type:'read-only-storage',minBindingSize:16}},
        {binding:1,visibility:4,buffer:{type:'storage',minBindingSize:144}}]);
    for(const g of p.bindGroups.slice(0,3).flatMap((d,g)=>d.entries.map(e=>[g,e.binding])))
      assert.ok(g[0]===0&&[0,18].includes(g[1]),'No additional captured resource may be invented');
    for(const name of ['proScreenUv','proCameraRay'])assert.equal(selector.functionRange(p.code,name).text,selector.functionRange(source,name).text);
    if(kind==='scalar')assert.equal(selector.functionRange(p.code,'intersectGlobalReliefDistance').text,root);
    if(kind==='seed')assert.equal(selector.functionRange(p.code,'seedReliefRoot').text,selector.functionRange(continued,'seedReliefRoot').text);
    programs[kind]=p;
  }
  return programs;
}

export function verifyConformingRootScalarControl(inputs,output){
  assert.equal(inputs.length,128);assert.equal(output.length,8*144);
  const records=[];let successfulControls=0;
  for(let i=0;i<8;i++){
    const recorded=inputs.readFloatLE(i*16+8),actual=output.readFloatLE(i*144+32);assert.ok(Number.isFinite(actual));
    for(let k=0;k<8;k++)assert.ok(Number.isFinite(output.readFloatLE(i*144+k*4)),'Finite reconstructed ray');
    const length=Math.hypot(...[0,1,2].map(k=>output.readFloatLE(i*144+16+k*4)));assert.ok(Math.abs(length-1)<1e-5,'Unit production ray');
    if(recorded>=0){assert.equal(output.readUInt32LE(i*144+32),inputs.readUInt32LE(i*16+8),'Successful recorded canonical root bits must match before seed execution');successfulControls++;}
    records.push({recorded,actual,recordedStatus:recorded<0?'negative-sentinel-budget-ambiguous':'nonnegative',
      scalarStatus:actual<0?'negative-sentinel-budget-ambiguous':'nonnegative',successfulControlMatched:recorded>=0?true:null});
  }
  assert.equal(successfulControls,4);return {successfulControls,records};
}

export function verifyConformingRootSeedControl(scalar,seed){
  assert.equal(scalar.length,8*144);assert.equal(seed.length,scalar.length);const counts={pending:0,hit:0,miss:0,invalid:0},records=[];
  for(let i=0;i<8;i++){
    const at=i*144,status=seed.readUInt32LE(at+128),steps=seed.readUInt32LE(at+132),t=seed.readFloatLE(at+120);
    assert.ok(status<=3&&steps<=1024);assert.equal(seed.readUInt32LE(at+136),7);assert.equal(seed.readUInt32LE(at+140),11);
    assert.equal(seed.readUInt32LE(at+120),scalar.readUInt32LE(at+32),'Seed result must retain scalar root bits');
    assert.equal(seed.readUInt32LE(at+32),seed.readUInt32LE(at+120));
    assert.equal(t>=0,status===1);assert.notEqual(status,3);counts[['pending','hit','miss','invalid'][status]]++;
    assert.ok(seed.subarray(at,at+32).equals(scalar.subarray(at,at+32)),'Production rays must be bit-identical across entries');
    for(let k=0;k<32;k++)assert.ok(Number.isFinite(seed.readFloatLE(at+k*4)),'Finite numeric continuation state');
    records.push({status:['pending','hit','miss','invalid'][status],steps,result:t,cursor:seed.readFloatLE(at+112),
      scope:'Negative scalar sentinel is not a physical miss; continuation cursor is not a first-root certificate'});
  }
  return {counts,records};
}
