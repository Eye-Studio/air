import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { compareRasterBanks, analyzeCharacterRasterPair } from '../tools/character-raster-pair-analysis.mjs';
function banks(width=16,height=16) {
  const hdr=new Uint16Array(width*height*4).fill(0x3c00),hit=new Float32Array(width*height*4),motion=new Uint16Array(width*height*4);
  for(let i=0;i<hit.length;i+=4){hit.set([0,1,0,4],i);motion.set([0x3400,0x3400,0x4c80,0xbc00],i);}
  return [hdr,hit,motion].map((a,i)=>({format:i===1?'rgba32float':'rgba16float',bytes:new Uint8Array(a.buffer)}));
}
test('raster comparison independently checks coverage, finite HDR/depth/normals and motion',()=>{
  const reference=banks();assert.equal(compareRasterBanks(reference,banks(),16,16).passed,true);
  for(const edit of [b=>{new Float32Array(b[1].bytes.buffer)[3]=-1;},b=>{new Float32Array(b[1].bytes.buffer)[0]=.001;},
    b=>{new Uint16Array(b[2].bytes.buffer)[0]=0x3800;},b=>{new Uint16Array(b[0].bytes.buffer)[0]=0x7e00;}]) {
    const changed=banks();edit(changed);assert.equal(compareRasterBanks(reference,changed,16,16).passed,false);
  }
});
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const archive=value=>value.map(bank=>({format:bank.format,sha256:sha(bank.bytes),base64:Buffer.from(bank.bytes).toString('base64')}));
function reportFixture(maskRows=2) {
  const base=banks(128,128),hit=new Float32Array(base[1].bytes.buffer);
  for(let y=58;y<58+maskRows;y++)for(let eye=0;eye<2;eye++)for(let x=0;x<25;x++)hit[(y*128+eye*64+x)*4+3]=-1;
  const raw=archive(base),rows=[];
  for(const layout of ['mono','stereo'])for(const name of ['idle','run','run-turn','jump'])rows.push({layout,name,status:0,outputs:[raw,raw,raw]});
  const wrongCurrent=banks(128,128);new Float32Array(wrongCurrent[1].bytes.buffer).set(hit);new Float32Array(wrongCurrent[1].bytes.buffer)[403]=-1;
  const wrongPrevious=banks(128,128);new Float32Array(wrongPrevious[1].bytes.buffer).set(hit);new Uint16Array(wrongPrevious[2].bytes.buffer)[400]=0x3800;
  rows.push({layout:'stereo',name:'run-turn',control:'current',outputs:archive(wrongCurrent)},
    {layout:'stereo',name:'run-turn',control:'previous',outputs:archive(wrongPrevious)},
    {layout:'stereo',name:'run-turn',control:'previous-stream',outputs:archive(wrongPrevious)},
    {layout:'stereo',name:'run-turn',occlusionGeometry:archive(banks(128,128))});
  return {inputSha256:'a'.repeat(64),width:128,height:128,vertices:65691,triangles:94800,rows,errors:[],retirement:{ownedDestroyed:true,deviceDestroyed:true}};
}

test('raw MRT analyzer requires three controls, bound occlusion and exact fallback without world/FPS admission',async()=>{
  const report=reportFixture(),input=report.inputSha256;
  const result=await analyzeCharacterRasterPair(report,input);
  assert.equal(result.rasterPairPassed,true);assert.equal(result.occludedPixels,100);
  assert.equal(result.worldTransportAccepted,false);assert.equal(result.shadowAccepted,false);assert.equal(result.performanceAccepted,false);assert.equal(result.defaultAccepted,false);
  const boundary=await analyzeCharacterRasterPair(reportFixture(1),input);
  assert.equal(boundary.occludedPixels,50);assert.equal(boundary.rasterPairPassed,true);
  await assert.rejects(analyzeCharacterRasterPair(report,'b'.repeat(64)),/Complete bound/);
  const missing=structuredClone(report);missing.rows.pop();await assert.rejects(analyzeCharacterRasterPair(missing,input),/Complete bound/);
  const poisoned=structuredClone(report);poisoned.rows[0].outputs[1][0].sha256='0'.repeat(64);await assert.rejects(analyzeCharacterRasterPair(poisoned,input),/digest mismatch/);
});

test('stereo rejects common-mode blank eye or static eye despite aggregate coverage/motion',()=>{
  for(const blank of [true,false]) {
    const common=banks();
    for(let y=0;y<16;y++)for(let x=8;x<16;x++) {
      if(blank)new Float32Array(common[1].bytes.buffer)[(y*16+x)*4+3]=-1;
      else new Uint16Array(common[2].bytes.buffer).fill(0,(y*16+x)*4,(y*16+x)*4+2);
    }
    assert.equal(compareRasterBanks(common,common,16,16).passed,true);
    const stereo=compareRasterBanks(common,common,16,16,2);
    assert.equal(stereo.passed,false);
    assert.ok(stereo.covered>100&&stereo.moving>100);
    assert.equal(stereo.eyes[1][blank?'covered':'moving'],0);
  }
  const changed=banks();new Float32Array(changed[1].bytes.buffer)[8*4]=.001;
  const result=compareRasterBanks(banks(),changed,16,16,2);
  assert.equal(result.eyes[0].failures,0);assert.equal(result.eyes[1].failures,1);
});

test('aggregate >100 and stereo >=50 gates remain strict; fixed normal/HDR tolerances still fail',()=>{
  for(const [left,right,expected] of [[50,51,true],[49,70,false],[50,50,false]]) {
    const sparse=banks(),seen=[0,0],hit=new Float32Array(sparse[1].bytes.buffer);
    for(let p=0;p<256;p++){const eye=p%16<8?0:1;if(seen[eye]++ >= [left,right][eye])hit[p*4+3]=-1;}
    assert.equal(compareRasterBanks(sparse,sparse,16,16,2).passed,expected);
  }
  const common=banks();
  const hit=new Float32Array(common[1].bytes.buffer);
  for(let p=0;p<256;p++)if(p>=100)hit[p*4+3]=-1;
  assert.equal(compareRasterBanks(common,common,16,16,2).passed,false);
  const motion=banks();new Uint16Array(motion[2].bytes.buffer).fill(0);
  assert.equal(compareRasterBanks(motion,motion,16,16).passed,false);
  for(const edit of [b=>{new Uint16Array(b[0].bytes.buffer)[0]=0x4000;},
    b=>{new Float32Array(b[1].bytes.buffer)[0]=.00021;}]) {
    const changed=banks();edit(changed);
    assert.equal(compareRasterBanks(banks(),changed,16,16,2).passed,false);
  }
});

test('analyzer rejects missing previous-stream control and motion controls with coverage changes',async()=>{
  const report=reportFixture(),input=report.inputSha256;
  const missing={...report,rows:report.rows.filter(row=>row.control!=='previous-stream')};
  await assert.rejects(analyzeCharacterRasterPair(missing,input),/Complete bound/);
  const substituted={...report,rows:report.rows.map(row=>row.control==='previous-stream'?{...row,control:'unknown'}:row)};
  await assert.rejects(analyzeCharacterRasterPair(substituted,input),/contrast inventory/);
  const unchanged={...report,rows:report.rows.map(row=>row.control==='previous-stream'?{...row,outputs:report.rows[0].outputs[0]}:row)};
  assert.equal((await analyzeCharacterRasterPair(unchanged,input)).rasterPairPassed,false);
  const motionAndCoverage=banks(128,128);
  const originalHit=report.rows[0].outputs[0][1];
  new Uint8Array(motionAndCoverage[1].bytes.buffer).set(Buffer.from(originalHit.base64,'base64'));
  new Float32Array(motionAndCoverage[1].bytes.buffer)[403]=-1;
  new Uint16Array(motionAndCoverage[2].bytes.buffer)[404]=0x3800;
  const changed={...report,rows:report.rows.map(row=>row.control==='previous-stream'?{...row,outputs:archive(motionAndCoverage)}:row)};
  const result=await analyzeCharacterRasterPair(changed,input);
  assert.ok(result.controls.find(c=>c.control==='previous-stream').comparison.maximum.motion>.02);
  assert.equal(result.controls.find(c=>c.control==='previous-stream').rejected,false);
  assert.equal(result.rasterPairPassed,false);
});

test('occlusion witness rejects wrong binding, nonfinite raw pixels and removals outside mask',async()=>{
  const report=reportFixture(),input=report.inputSha256;
  const replace=witness=>({...report,rows:report.rows.map(row=>row.occlusionGeometry?{...row,...witness}:row)});
  for(const binding of [{layout:'mono'},{name:'idle'}])await assert.rejects(analyzeCharacterRasterPair(replace(binding),input),/Bound stereo/);
  for(const edit of [b=>{new Uint16Array(b[0].bytes.buffer)[0]=0x7e00;},
    b=>{new Float32Array(b[1].bytes.buffer)[3]=Infinity;},
    b=>{new Uint16Array(b[2].bytes.buffer)[0]=0x7e00;}]) {
    const raw=banks(128,128);edit(raw);
    const result=await analyzeCharacterRasterPair(replace({occlusionGeometry:archive(raw)}),input);
    assert.equal(result.occlusion.passed,false);assert.equal(result.rasterPairPassed,false);
  }
  // Common-mode removal outside either the horizontal or vertical mask must fail.
  for(const [startX,startY] of [[32,58],[0,0],[0,71]]) {
    const wrong=banks(128,128),hit=new Float32Array(wrong[1].bytes.buffer);
    for(let y=startY;y<startY+2;y++)for(let eye=0;eye<2;eye++)for(let x=startX;x<startX+25;x++)hit[(y*128+eye*64+x)*4+3]=-1;
    const raw=archive(wrong);
    const misplaced={...report,rows:report.rows.map(row=>row.layout==='stereo'&&row.name==='run-turn'&&row.status===0?
      {...row,outputs:[raw,raw,raw]}:row)};
    const result=await analyzeCharacterRasterPair(misplaced,input);
    assert.equal(result.occludedPixels,100);assert.equal(result.occlusion.passed,false);
  }
});

test('analyzer rejects common-mode blank stereo eye and witness without retained visible pixels',async()=>{
  const report=reportFixture(),input=report.inputSha256,blank=banks(128,128);
  const hit=new Float32Array(blank[1].bytes.buffer);
  for(let y=0;y<128;y++)for(let x=64;x<128;x++)hit[(y*128+x)*4+3]=-1;
  const raw=archive(blank);
  const changed={...report,rows:report.rows.map(row=>row.layout==='stereo'&&row.name==='run-turn'&&row.status===0?
    {...row,outputs:[raw,raw,raw]}:row)};
  const result=await analyzeCharacterRasterPair(changed,input);
  assert.equal(result.cases.find(c=>c.layout==='stereo'&&c.name==='run-turn').parity.passed,false);
  assert.equal(result.occlusion.eyes[1].retained,0);assert.equal(result.rasterPairPassed,false);
});
