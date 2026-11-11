import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';

const sequence=['reference','candidate','candidate','reference','reference','candidate'];
const sha=b=>createHash('sha256').update(b).digest('hex');
const summarize=values=>{const a=[...values].sort((x,y)=>x-y);assert.equal(a.length,84);
  assert.ok(a.every(v=>Number.isFinite(v)&&v>0));return{medianMs:a[41],p95Ms:a[79]};};
const changed=(a,b)=>{assert.equal(a.length,b.length);let n=0;for(let i=0;i<a.length;i+=4)
  if(a[i]!==b[i]||a[i+1]!==b[i+1]||a[i+2]!==b[i+2])n++;return n;};

export async function verifyLocalShadowRhi(directory) {
  const read=typeof directory==='function'?directory:name=>readFile(resolve(directory,name));
  const file=name=>read('probe/'+name),json=async name=>JSON.parse(await file(name));
  const owner=JSON.parse(await read('owner.json'));assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  const manifest=await json('manifest.json');assert.equal(manifest.schema,1);
  for(const [name,pin]of Object.entries(manifest.pins)){
    const bytes=await file(name);assert.equal(bytes.length,pin.bytes);assert.equal(sha(bytes),pin.sha256);
  }
  const final=await json('final.json'),r=await json('report.json'),cleanup=await json('cleanup.json');
  const sameRhi=r.candidate==='same-rhi-local-shadow-all-methods';
  const visibilityLoop=r.physicalResourceSharing?.visibilityLoop===true;
  const allMethods=sameRhi||r.candidate==='combined-local-shadow-all-methods';
  const cases=(allMethods?[3,0,2,2.5]:[3]).flatMap(mode=>[0,1].map(pose=>({mode,pose})));
  assert.equal(final.passed,true);assert.deepEqual(final.errors,[]);assert.deepEqual(final.warnings,[]);
  assert.ok(allMethods||r.candidate==='combined-local-shadow-method3');assert.deepEqual(r.sequence,sequence);assert.deepEqual(r.cases,cases);
  assert.deepEqual(r.errors,[]);assert.deepEqual(r.warnings,[]);assert.equal(r.cache.pending,0);
  assert.deepEqual(r.device,{physicalRequests:1,borrowedReturns:sameRhi?0:1,storageBuffers:8});
  if(sameRhi){
    assert.equal(r.lease.acquisitions,1);assert.equal(r.lease.owners.reference.acquired,true);
    assert.equal(r.lease.owners.candidate.attempted,false);
    const shared=r.physicalResourceSharing;assert.equal(shared.rhiIdentity,true);assert.equal(shared.canvasIdentity,true);assert.equal(shared.rhiCreations,1);
    if(shared.packedCharacterRead===true){
      const admission=await json('packed-character-admission.json');assert.deepEqual(admission,shared.characterAdmission);
      assert.equal(admission.binding,7);assert.equal(admission.distinctBuffers,1);
      assert.ok(Number.isSafeInteger(admission.storageBytes)&&admission.storageBytes>=16&&admission.storageBytes%16===0);
      assert.ok(Number.isSafeInteger(admission.offset)&&admission.offset>=0&&admission.offset%16===0);
      assert.ok((await file('source-character-shadow-packed-read.mjs')).length>0);
    }
    if(shared.rootUniform===true){
      const admission=await json('root-character-admission.json');assert.deepEqual(admission,shared.characterAdmission);
      assert.equal(admission.binding,7);assert.equal(admission.distinctBuffers,1);
      assert.equal(admission.rootByteOffset,525056);assert.equal(admission.rootFloatBase,131264);
      assert.equal(admission.offset,0);assert.equal(admission.storageBytes,17302272);
      assert.ok((await file('source-character-root-uniform.mjs')).length>0);
      for(const row of shared.pair.pipelines)for(const a of row.alternatives){
        const source=(await file(a.sourceFile)).toString();
        assert.match(source,/@group\(3\) @binding\(0\) var<uniform> qaCharacterRootUniform/);
        assert.match(source,/triBase - nodes \* 8 == 131264/);
      }
    }
    assert.equal(shared.pair.state,'ready');assert.equal(shared.pair.defaultActivated,false);assert.equal(shared.pair.affectedPipelines,2);
    assert.deepEqual(shared.pair.methods,[3,0,2,2.5]);
    assert.deepEqual(shared.pair.pipelines.map(p=>p.entryPoint),['directMain','specularMain']);
    for(const row of shared.pair.pipelines){
      assert.equal(sha(await file(row.referenceFile)),row.referenceSha256);
      assert.deepEqual(row.alternatives.map(a=>a.method),[3,0,2,2.5]);
      for(const a of row.alternatives){assert.equal(sha(await file(a.sourceFile)),a.sha256);
        assert.ok((await json(a.diagnosticsFile)).every(m=>m.type!=='error'));}
    }
  }else{assert.equal(r.lease.physicalSameDevice,true);assert.equal(r.lease.sharedPipelineCache,true);}
  assert.deepEqual(cleanup.failures,[]);assert.deepEqual(cleanup.errors,[]);assert.deepEqual(cleanup.warnings,[]);
  assert.equal(cleanup.budget.liveBytes,0);assert.deepEqual(cleanup.budget.live,[]);
  assert.equal(cleanup.budget.created,cleanup.budget.destroyed);assert.equal(cleanup.lease.releases,sameRhi?1:2);
  const metadata=await json('input-metadata.json');assert.equal(metadata.triangleCount,94800);assert.equal(metadata.poseCount,2);
  assert.notEqual(metadata.poses[0].packetSha256,metadata.poses[1].packetSha256);
  assert.equal(metadata.lineLightCount,2);assert.equal(metadata.boxCount,8);
  if(!visibilityLoop)assert.equal(r.methodStatuses.find(s=>s.name==='reference').status.state,'disabled');
  const lastMethod=cases.at(-1).mode;
  if(visibilityLoop){
    assert.equal(sameRhi,true);assert.equal(r.physicalResourceSharing.packedCharacterRead,false);assert.equal(r.physicalResourceSharing.rootUniform,false);
    for(const s of r.methodStatuses)assert.deepEqual(s.status,{state:'not-applicable',reason:'Generic runtime-method source; no method bank requested'});
  }else assert.deepEqual(r.methodStatuses.find(s=>s.name==='candidate').status,sameRhi?{requested:null,active:null,state:'disabled',error:null}
    :{requested:lastMethod,active:lastMethod,state:'ready',error:null});
  const codes=[];
  for(const row of r.modules){const b=await file(row.name);assert.equal(sha(b),row.sha256);codes.push(b.toString());}
  assert.ok(codes.some(s=>s.includes('fn directMain(')));assert.ok(codes.some(s=>s.includes('fn specularMain(')));
  assert.ok(!codes.some(s=>s.includes('fn specularEvaluateQuery(')),'No auxiliary query graph');
  const all={reference:cases.map(()=>[]),candidate:cases.map(()=>[])},baseline=[];
  assert.equal(r.cohorts.length,6);
  for(const [i,c]of r.cohorts.entries()){
    assert.equal(c.index,i);assert.equal(c.owner,sequence[i]);assert.equal(c.states.length,cases.length);
    assert.equal(c.ready.core.state,'ready');assert.equal(c.ready.reflection.base,'ready');assert.equal(c.ready.timing.available,true);
    for(const [j,s]of c.states.entries()){
      assert.deepEqual({mode:s.mode,pose:s.pose},cases[j]);assert.equal(s.stateIndex,j);
      assert.equal(s.gpu.length,40);assert.equal(s.cpu.length,28);
      assert.equal(s.uniforms.wordCount,124);assert.equal(s.uniforms.format,'cpu-f32-u32/v1');
      const u=new Float32Array(new Uint32Array(s.uniforms.words).buffer);
      assert.deepEqual([u[0],u[1],u[13],u[14],u[18],u[90]],[512,320,1,s.mode,1,2]);
      for(const f of s.gpu){assert.ok(Number.isFinite(f.gpuFrameMs)&&f.gpuFrameMs>0);assert.equal(f.gpuPassTruncated,false);
        for(const p of ['pro-trace','direct-tiled-light-transport','specular-tiled-light-transport','beginRenderPass'])assert.ok(f.gpuPassMs[p]>0);}
      for(const row of s.cpu)assert.deepEqual(row.counters,{buffers:0,textures:0,externalUploads:0});
      all[c.owner][j].push(...s.gpu.slice(12).map(f=>f.gpuFrameMs));
      assert.equal(s.image,`cohort${i}-state${j}`);const image=await file(s.image+'.rgba');assert.equal(image.length,1024*640*4);
      if(i===0)baseline[j]=image;else assert.ok(image.equals(baseline[j]),'Exact complete frame '+s.image);
    }
  }
  const on=await file('actor-on.rgba');
  const actor=changed(on,await file('actor-off.rgba')),shadow=changed(on,await file('shadow-off.rgba'));
  assert.equal(actor,r.witness.actorPixels);assert.ok(actor>100);assert.equal(shadow,r.witness.shadowPixels);assert.ok(shadow>0);
  const states=cases.map((setting,i)=>{const reference=summarize(all.reference[i]),candidate=summarize(all.candidate[i]);
    return{...setting,reference,candidate,medianRatio:candidate.medianMs/reference.medianMs,p95Ratio:candidate.p95Ms/reference.p95Ms};});
  return{sameRhi,packedCharacterRead:r.physicalResourceSharing?.packedCharacterRead===true,
    ...(visibilityLoop?{visibilityLoop:true}:{}),
    ...(r.physicalResourceSharing?.rootUniform===true?{rootUniform:true}:{}),
    allMethods,imagesExact:true,actorPixels:actor,shadowPixels:shadow,states,resourcesReleased:cleanup.budget.destroyed,
    performanceAccepted:states.every(s=>s.medianRatio<=1.05&&s.p95Ratio<=1.05),
    limits:`Frozen dry Lab ${allMethods?'methods3/0/2/2.5':'method3'} full-RHI only; ${sameRhi?'QA pipeline swaps, not async bank transitions; ':''}not wet/ordinary browser/Rocket/native/mobile or cold-cache startup acceptance`};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)
  console.log(JSON.stringify(await verifyLocalShadowRhi(process.argv[2]),null,2));
