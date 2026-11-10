import {createHistoricalRadiometricV2Provider} from '../tests/helpers/historical-radiometric-provider.mjs';
import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import {zipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {PNG} from 'pngjs';
import {decodeHalf} from './dof-prefilter-gpu.mjs';
import {loadRegionalSourceHost} from './helpers/regional-source-root.mjs';
import {summarizeRegionalReflection} from './helpers/regional-reflection-witnesses.mjs';
import {packControlledSceneGeometry} from './helpers/controlled-scene-buffers.mjs';
import {verifyRegionalHostEvidence} from './helpers/regional-host-evidence.mjs';
import {loadRegionalReferenceCapture} from './helpers/regional-reference-capture.mjs';
import {summarizeRegionalProfile} from './helpers/regional-profile.mjs';
import {selectReliefSourceCapability} from '../engine/terrain/relief-source-capability.mjs';

const [input,destination]=process.argv.slice(2);assert.ok(input&&destination);
const root=resolve(input),out=resolve(destination),entries={};
const sha=b=>createHash('sha256').update(b).digest('hex');
const read=async name=>{const b=await readFile(join(root,name));entries[name]=b;return b;};
const owner=JSON.parse(await read('owner.json')),report=JSON.parse(await read('probe/report.json'));
assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
const frozen=report.reference?await loadRegionalReferenceCapture(process.env.AIR_REGIONAL_REFERENCE_CAPTURE):null;
if(frozen)assert.deepEqual(report.reference,frozen.receipt);
const profileOnly=report.profileOnly===true;
const activeCapability=report.sourceCapability??'regional-v1';
assert.ok(['regional-v1','single-point-v3','point-pair-v3-v4'].includes(activeCapability));
assert.ok(!profileOnly||!frozen);
const names=frozen||profileOnly?[activeCapability]:['full',activeCapability];
assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);assert.equal(report.records.length,frozen||profileOnly?6:12);
for(const [name,pin]of Object.entries(report.pins)){
  assert.ok(name&&!name.includes('/')&&!name.includes('\\')&&!name.includes('..'));
  const bytes=await read('probe/'+name);assert.equal(bytes.length,pin.bytes);assert.equal(sha(bytes),pin.sha256);
}
const get=name=>entries['probe/'+name],rawFrame=get('frame.bin'),rawRelief=get('scene-18.bin');
const frame=new Float32Array(rawFrame.buffer,rawFrame.byteOffset,rawFrame.length/4);
const relief=new Float32Array(rawRelief.buffer,rawRelief.byteOffset,rawRelief.length/4);
if(report.sourceCapability)assert.equal(selectReliefSourceCapability(relief,{adaptive:true}),activeCapability);
const W=report.width??256,H=report.height??192,N=W*H;
assert.ok([256,512].includes(W)&&[192,320].includes(H));
assert.equal(frame[0],W);assert.equal(frame[1],H);assert.equal(frame[15],1);assert.equal(frame[17],0);
assert.equal(frame[18],1);assert.equal(frame[63],0);
if(frozen){
  assert.deepEqual(rawFrame,frozen.get('frame.bin'));
  assert.deepEqual(JSON.parse(get('params.json')),JSON.parse(frozen.get('params.json')));
  for(const binding of [1,6,7,12,16,17,18])assert.deepEqual(get('scene-'+binding+'.bin'),frozen.get('scene-'+binding+'.bin'));
}
const geometry=JSON.parse(get('geometry.json')),packedGeometry=packControlledSceneGeometry(geometry);
for(const [n,data]of [[1,packedGeometry.spheres],[6,packedGeometry.boxes]])
  assert.deepEqual(get('scene-'+n+'.bin'),Buffer.from(data.buffer,data.byteOffset,data.byteLength));
const sourceHost=await loadRegionalSourceHost();
if(get('source-root.json'))assert.deepEqual(JSON.parse(get('source-root.json')),sourceHost.provenance);
else assert.equal(sourceHost.provenance.explicit,false,'Old captures cannot claim an explicit selected source');
const h=await sourceHost.loadRayTransport('specular'),ray=createHistoricalRadiometricV2Provider(h.ray);
if(sourceHost.provenance.explicit){
  Object.assign(entries,await verifyRegionalHostEvidence({sourceRoot:sourceHost.root,window:h.window,
    captured:path=>get('source-'+path.replaceAll('/','__')),contracts:JSON.parse(get('contracts.json'))}));
}
const params=JSON.parse(get('params.json')),selector=h.window.EngineWgslModuleSelector;
assert.equal(params.primaryWater,false);assert.equal(params.globalRelief,true);assert.equal(params.cloudTransport,false);
for(const name of names){
  const p={...params,reliefSourceCapability:name};
  for(const [id,entry]of [['trace','traceMain'],['atmosphere','atmosphereMain']])
    assert.equal(get(name+'-'+(id==='trace'?'primary':id)+'.wgsl').toString(),
      selector.selectStageModuleSource(h.manifest.buildRayPassWGSL(ray,id,p),entry));
  for(const [role,stages]of [['Direct',h.manifest.DIRECT_TRANSPORT_STAGES],['Specular',h.manifest.getSpecularTransportStages(p)]]){
    const graph=h.manifest['build'+role+'TransportWGSL'](ray,p);
    assert.deepEqual(JSON.parse(get(name+'-'+role.toLowerCase()+'-manifest.json')),JSON.parse(JSON.stringify(graph.manifest)));
    for(const stage of stages)assert.equal(get(name+'-'+stage.id+'.wgsl').toString(),graph.files[stage.file]);
  }
}
const witnesses=[],costs=[],controls=[];
const median=v=>[...v].sort((a,b)=>a-b)[1];
for(const terrain of ['resident','relief-only']){
  if(terrain==='relief-only')assert.ok(get(terrain+'-terrain.bin').every(b=>b===0));
  else assert.deepEqual(get(terrain+'-terrain.bin'),get('scene-16.bin'));
  for(const name of names){
    for(let sample=0;sample<3;sample++){
      for(const binding of [0,1,2,3,4,5,9]){
        const bytes=get(`${terrain}-${name}-${sample}-${binding}.bin`);
        assert.equal(bytes.length,N*(binding===0?16:8));
        for(let i=0;i<N*4;i++)assert.ok(Number.isFinite(binding===0?bytes.readFloatLE(i*4):decodeHalf(bytes.readUInt16LE(i*2))));
        assert.deepEqual(bytes,frozen?frozen.get(`${terrain}-full-0-${binding}.bin`):get(`${terrain}-${profileOnly?activeCapability:'full'}-0-${binding}.bin`));
      }
      const tick=get(`${terrain}-${name}-${sample}-ticks.bin`),ms=Number(tick.readBigUInt64LE(8)-tick.readBigUInt64LE(0))/1e6;
      assert.ok(ms>0&&Number.isFinite(ms));
      const row=report.records.filter(r=>r.terrain===terrain&&r.name===name&&r.sample===sample);
      assert.equal(row.length,1);assert.equal(row[0].gpuMs,ms);
    }
    if(profileOnly&&N>256*256){
      const hit=get(`${terrain}-${name}-0-0.bin`),color=get(`${terrain}-${name}-0-1.bin`),material=get(`${terrain}-${name}-0-2.bin`);
      let spheres=0;for(let i=0;i<N;i++)if(hit.readFloatLE(i*16+12)>0
        &&decodeHalf(material.readUInt16LE(i*8+6))>=0&&decodeHalf(color.readUInt16LE(i*8+6))>=.01)spheres++;
      assert.ok(spheres>20);
      const partial={terrain,name,spheres,scratchScope:'last-tile-only/not-full-view-witness'};
      assert.deepEqual(report.witnesses.find(r=>r.terrain===terrain&&r.name===name),partial);witnesses.push(partial);
      continue;
    }
    const derived=summarizeRegionalReflection({frame,relief,manifest:JSON.parse(get(name+'-specular-manifest.json')),
      scratch:get(`${terrain}-${name}-scratch.bin`),primaryHit:get(`${terrain}-${name}-0-0.bin`),
      primaryColor:get(`${terrain}-${name}-0-1.bin`),primaryMaterial:get(`${terrain}-${name}-0-2.bin`)});
    const {fineSupportHits,...recorded}=derived;
    assert.deepEqual(report.witnesses.find(r=>r.terrain===terrain&&r.name===name),{terrain,name,...recorded});
    assert.ok(derived.spheres>20&&derived.active>20&&derived.hits>10&&derived.misses>10);
    if(terrain==='relief-only')assert.ok(fineSupportHits>10);
    witnesses.push({terrain,name,...derived});
  }
  const on=get(`${terrain}-${activeCapability}-0-9.bin`),off=get(terrain+'-off.bin');let difference=0;
  for(let i=0;i<N;i++)for(let c=0;c<3;c++)if(on.readUInt16LE(i*8+c*2)!==off.readUInt16LE(i*8+c*2))difference++;
  assert.ok(difference>100);assert.deepEqual(report.controls.find(c=>c.terrain===terrain&&c.kind==='off'),{terrain,kind:'off',difference});
  controls.push({terrain,kind:'off',difference});
  for(const stage of ['specularExpand','specularLighting','specularSolarLighting','specularCompose']){
    const bad=get(terrain+'-omit-'+stage+'.bin');let failedRgb=0;
    for(let i=0;i<N;i++)for(let c=0;c<3;c++){
      const offset=i*8+c*2;if(!Number.isFinite(decodeHalf(bad.readUInt16LE(offset)))||bad.readUInt16LE(offset)!==on.readUInt16LE(offset))failedRgb++;
    }
    const inactiveLocal=profileOnly&&stage==='specularLighting'&&frame[35]===0&&!params.lineLighting;
    if(!inactiveLocal)assert.ok(failedRgb>0,stage);
    const recorded=report.controls.find(c=>c.terrain===terrain&&c.kind==='omit'&&c.stage===stage);
    assert.equal(recorded.rejected,failedRgb>0);
    if(inactiveLocal)assert.equal(recorded.expectedInactiveLocal,true);
    controls.push({terrain,kind:'omit',stage,failedRgb,...(inactiveLocal?{expectedInactiveLocal:true}:{})});
  }
  costs.push({terrain,fullMedianMs:frozen||profileOnly?null:median(report.records.filter(r=>r.terrain===terrain&&r.name==='full').map(r=>r.gpuMs)),
    regionalMedianMs:median(report.records.filter(r=>r.terrain===terrain&&r.name===activeCapability).map(r=>r.gpuMs))});
}
const profile=get('profile.json')?await summarizeRegionalProfile(JSON.parse(get('profile.json')),async file=>get(file)):null;
const queuedProfile=get('queued-profile.json')?await summarizeRegionalProfile(JSON.parse(get('queued-profile.json')),
  async file=>get(file),{samples:64,warmup:16,prefix:'queued-profile'}):null;
if(queuedProfile)for(const terrain of ['resident','relief-only'])for(const binding of [0,1,2,3,4,5,9])
  assert.deepEqual(get(`queued-final-${terrain}-${binding}.bin`),frozen?frozen.get(`${terrain}-full-0-${binding}.bin`):get(`${terrain}-${profileOnly?activeCapability:'full'}-0-${binding}.bin`));
const summary={scope:activeCapability==='regional-v1'?report.scope:report.scope.replace('fine-v1',activeCapability),
  sourceCapability:activeCapability,...(activeCapability!=='regional-v1'?{capturedScope:report.scope}:{}),
  reference:report.reference??null,profile,queuedProfile,
  comparison:profileOnly?(activeCapability==='regional-v1'?'regional-self-repeat/not-full-reference':'source-self-repeat/not-full-reference'):'full-reference',
  primaryAndHdrBuffersCompared:frozen||profileOnly?42:84,witnesses,costs,controls,
  limits:['Three samples with other Chrome load; not steady-state/FPS acceptance','No actor/real texture atlas/glass/glossy/post/presentation',
    'Tile-reuse equality asserted by the executed child, but separate tiled readbacks were not retained','Not native-window or ordinary browser activation']};
entries['summary.json']=Buffer.from(JSON.stringify(summary,null,2));
const blobs={},index={version:1,entries:{}};
for(const [name,bytes]of Object.entries(entries)){const hash=sha(bytes);index.entries[name]={bytes:bytes.length,sha256:hash};blobs['blobs/'+hash]=bytes;}
blobs['index.json']=Buffer.from(JSON.stringify(index));await mkdir(out);
const archive=Buffer.from(zipSync(blobs,{level:9}));await writeFile(join(out,'qualification.zip'),archive,{flag:'wx'});
await writeFile(join(out,'summary.json'),JSON.stringify({...summary,archiveBytes:archive.length,archiveSha256:sha(archive)},null,2),{flag:'wx'});
for(const name of names){
  const bytes=get('resident-'+name+'-0-5.bin'),png=new PNG({width:W,height:H});
  for(let i=0;i<N;i++){for(let c=0;c<3;c++){const hdr=Math.max(0,decodeHalf(bytes.readUInt16LE(i*8+c*2)));png.data[i*4+c]=Math.round(255*Math.pow(hdr/(1+hdr),1/2.2));}png.data[i*4+3]=255;}
  await writeFile(join(out,name+'-preview.png'),PNG.sync.write(png),{flag:'wx'});
}
console.log(JSON.stringify({...summary,archiveBytes:archive.length,archiveSha256:sha(archive)}));
