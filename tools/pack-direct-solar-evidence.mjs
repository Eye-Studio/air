import assert from 'node:assert/strict';
import {readFile,readdir,mkdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {zipSync,unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {decodeHalf} from './dof-prefilter-gpu.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

export async function verifySolarEvidence(read){
  const report=JSON.parse(await read('probe/report.json'));
  const owner=JSON.parse(await read('owner.json'));
  assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  assert.equal(report.passed,true);assert.ok(['solar','combined','local-combined','directional-combined'].includes(report.variant));assert.deepEqual(report.errors,[]);
  const directional=report.variant==='directional-combined';
  const combined=report.variant!=='solar',local=report.variant==='local-combined'||directional;
  assert.equal(report.width,320);assert.equal(report.height,192);assert.equal(report.records.length,16);
  for(const [name,pin]of Object.entries(report.pins)){
    const bytes=await read('probe/'+name);assert.equal(bytes.length,pin.bytes);assert.equal(sha(bytes),pin.sha256,name);
  }
  const archive=await readFile(new URL('../docs/evidence/direct-shadow-frame-20261110/qualification.zip',import.meta.url));
  assert.equal(sha(archive),'2fcb5cfa7e16a988d2be72c320f8ca9eb1a2ca15af830fdd2fa247cee7071810');
  const old=unzipSync(archive);
  for(const binding of [0,1,2,3])assert.deepEqual(await read(`probe/primary-${binding}.bin`),Buffer.from(old[`primary-${binding}.bin`]));
  const keys=new Set();
  for(const r of report.records){
    assert.equal(r.name,'candidate');assert.equal(r.exact,true);assert.ok([0,2,3,-1].includes(r.mode));
    assert.ok(Number.isInteger(r.sample)&&r.sample>=0&&r.sample<4);
    const key=`${r.mode}:${r.sample}`;assert.ok(!keys.has(key));keys.add(key);
    const stem=`probe/mode-${r.mode}-candidate-${r.sample}`;
    assert.deepEqual(await read(stem+'.bin'),Buffer.from(old[`mode-${r.mode}-baseline-0.bin`]));
    const ticks=await read(stem+'-timestamps.bin');assert.equal(ticks.length,16);
    assert.equal(Number(ticks.readBigUInt64LE(8)-ticks.readBigUInt64LE(0))/1e6,r.gpuMs);
  }
  for(const mode of [0,2,3,-1]){
    const state=await read(`probe/mode-${mode}-${combined?'combined':'solar'}-scratch.bin`);let consumed=0;
    for(let i=0;i<64*192;i++){
      if(combined){
        const start=i*464;assert.equal(state.readUInt32LE(start+32),0);
        if(state.readUInt32LE(start+28)===1)assert.equal(state.readUInt32LE(start+24),2);
        if(state.readUInt32LE(start+20)===4)consumed++;
      }else{
        const value=state.readUInt32LE(i*48+28);assert.ok(value===1||value===4);
        if(value===4)consumed++;
      }
    }
    assert.ok(consumed>100,'Real atmosphere queries required');
  }
  const controls=JSON.parse(await read('probe/solar-controls.json'));
  const sunOmissions=['directSunShadowPrepare','directSunShadowBody','directSunShadowCharacter','directSolarVisibility'];
  assert.deepEqual(controls.map(c=>c.omit),['directSolarAirPrepare','directSolarAirBody','directSolarLighting',...(combined?['directSkyResolve']:[]),
    ...(local?['directShadowPrepare','directShadowBody','directShadowCharacter','directShadowReduce','directLighting']:[]),
    ...(directional?sunOmissions:[])]);
  for(const control of controls){
    const bytes=await read(`probe/negative-${control.omit}-scratch.bin`);let invalid=0;
    const sunControl=directional&&sunOmissions.includes(control.omit);
    const expectedPixels=control.omit==='directSkyResolve'||sunControl?256*192:64*192;
    if(combined)assert.equal(control.inspectedPixels,expectedPixels);
    for(let i=0;i<expectedPixels;i++){
      if(combined){const start=i*464;
        if(bytes.readUInt32LE(start+32)!==0||(bytes.readUInt32LE(start+28)===1&&bytes.readUInt32LE(start+24)!==2))invalid++;
      }else if(![1,4].includes(bytes.readUInt32LE(i*48+28)))invalid++;
    }
    assert.equal(invalid,control.invalid);
    if(control.omit==='directSkyResolve'){
      const hit=await read('probe/primary-0.bin');let expected=0;
      for(let y=0;y<192;y++)for(let x=0;x<256;x++)if(hit.readFloatLE((y*320+x)*16+12)<0)expected++;
      assert.ok(expected>0);assert.equal(control.expectedInvalid,expected);assert.equal(invalid,expected);
    }else if(sunControl){
      let expected=0;
      if(['directSunShadowBody','directSunShadowCharacter'].includes(control.omit)){
        const prefixName=`negative-${control.omit}-prefix.bin`;
        assert.equal(control.prefixName,prefixName);assert.ok(report.pins[prefixName]);
        const prefix=await read('probe/'+prefixName),wanted=control.omit==='directSunShadowBody'?2:3;
        assert.equal(prefix.length,expectedPixels*464);
        for(let i=0;i<expectedPixels;i++){
          const start=i*464;
          if(prefix.readUInt32LE(start+28)!==3)continue;
          assert.equal(prefix.readUInt32LE(start+32),0,'Sun prefix must have no prior error');
          const count=prefix.readUInt32LE(start+36);assert.ok(count<=10,'Sun query count must be bounded');
          for(let lane=0;lane<count;lane++)if(prefix.readUInt32LE(start+48+lane*32+28)===wanted){expected++;break;}
        }
      }else{
        const hit=await read('probe/primary-0.bin'),packed=await read('probe/primary-2.bin');
        for(let y=0;y<192;y++)for(let x=0;x<256;x++){
          const index=y*320+x,t=hit.readFloatLE(index*16+12);
          const rawFlags=decodeHalf(packed.readUInt16LE(index*8+4));
          assert.ok(Number.isFinite(t)&&Number.isFinite(rawFlags));
          const flags=Math.floor(rawFlags+.01);
          if(t>=0&&!(flags&4))expected++;
        }
      }
      assert.ok(expected>0,'Sun omission must have real dependent receivers');
      assert.equal(control.expectedInvalid,expected,control.omit+' reported expectation');
      assert.equal(invalid,expected,control.omit+' exact dependent receiver count');
    }else assert.ok(invalid>100);
  }
  if(combined){
    const bodies=['directSkyViewBody','directSkySunBody','directSolarAirBody',...(local?['directShadowBody']:[]),
      ...(directional?['directSunShadowBody']:[])];
    const source=await read('probe/candidate-'+bodies[0]+'.wgsl');
    for(const id of bodies)assert.deepEqual(await read('probe/candidate-'+id+'.wgsl'),source);
    const actual=report.compiles.filter(c=>bodies.some(id=>c.label==='candidate-'+id));
    assert.equal(actual.length,bodies.length);assert.equal(actual.filter(c=>c.cached===true).length,bodies.length-1);
  }
  if(directional){
    assert.deepEqual(await read('probe/candidate-directShadowCharacter.wgsl'),
      await read('probe/candidate-directSunShadowCharacter.wgsl'));
    const characters=report.compiles.filter(c=>['candidate-directShadowCharacter','candidate-directSunShadowCharacter'].includes(c.label));
    assert.equal(characters.length,2);
    assert.equal(characters.filter(c=>c.label==='candidate-directShadowCharacter').length,1);
    assert.equal(characters.filter(c=>c.label==='candidate-directSunShadowCharacter').length,1);
    assert.equal(characters.filter(c=>c.cached===true).length,1);
    assert.equal(characters.find(c=>c.label==='candidate-directSunShadowCharacter').cached,true);
  }
  if(local)assert.deepEqual(await read('probe/controls-frame.bin'),await read('probe/mode-0-frame.bin'));
  return{fullFrameOutputs:16,negativeControls:controls.length,observedF16Ulp:0,compiler:report.compiles,
    promotionAccepted:false,limits:'Full Direct fixture, no actor/post/presentation; Chrome contention, not game FPS or startup acceptance'};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [input,destination,...rejected]=process.argv.slice(2);assert.ok(input&&destination);
  const root=resolve(input),read=key=>readFile(join(root,key)),summary=await verifySolarEvidence(read);
  const entries={},blobs={};
  for(const prefix of ['', 'probe/'])for(const name of await readdir(join(root,prefix))){
    if(!prefix&&!['owner.json','stdout.log','stderr.log'].includes(name))continue;
    const key=prefix+name,bytes=await read(key),hash=sha(bytes);
    entries[key]={sha256:hash,bytes:bytes.length};blobs['blobs/'+hash]=new Uint8Array(bytes);
  }
  for(const [i,path]of rejected.entries()){
    const owner=JSON.parse(await readFile(join(resolve(path),'owner.json')));
    assert.equal(owner.passed,false);assert.equal(owner.code,1);assert.equal(owner.deadlineExpired,false);
    for(const name of ['owner.json','stderr.log','probe/progress.json','probe/records.json',
      'probe/source-tools__direct-shadow-frame-gpu.mjs']){
      const bytes=await readFile(join(resolve(path),name)),hash=sha(bytes);
      entries[`rejected/${i}/${name}`]={sha256:hash,bytes:bytes.length};blobs['blobs/'+hash]=new Uint8Array(bytes);
    }
  }
  blobs['index.json']=new TextEncoder().encode(JSON.stringify({version:1,entries,summary},null,2));
  const archive=zipSync(blobs,{level:6});await mkdir(resolve(destination),{recursive:true});
  await writeFile(join(resolve(destination),'qualification.zip'),archive,{flag:'wx'});
  console.log(JSON.stringify({bytes:archive.length,sha256:sha(archive),summary},null,2));
}
