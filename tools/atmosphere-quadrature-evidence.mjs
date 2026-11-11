import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {readRocketSunElevationCapture} from './rocket-sun-elevation-evidence.mjs';
import {validateAtmosphereFramePair} from './atmosphere-budget-evidence.mjs';
import {analyzeHdrPair} from '../engine/render/hdr-pair-error.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
export async function readQuadratureEvidence(directory,reference){
  const read=(root,name)=>readFile(resolve(root,'probe',name));
  const json=async(root,name)=>JSON.parse(await read(root,name));
  const [current,previous]=await Promise.all([directory,reference].map(root=>readRocketSunElevationCapture(root,{budgeted:true})));
  const settings=await json(directory,'input-settings.json');assert.equal(settings.atmosphereQuadratureReuse,true);
  delete settings.atmosphereQuadratureReuse;
  assert.deepEqual(settings,await json(reference,'input-settings.json'));
  for(const file of ['global-relief.bin','fixture.json'])assert.ok((await read(directory,file)).equals(await read(reference,file)));
  const factory=await read(directory,'quadrature-builder.js'),provenance=await json(directory,'source-provenance.json');
  const source=provenance.files.find(f=>f.relativePath==='shaders/webgpu/ray-atmosphere-query-budget.js');
  assert.ok(source);assert.equal(sha(factory),source.sha256);
  const window={};vm.runInNewContext(await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),{window});
  vm.runInNewContext(factory.toString(),{window});
  const original=await read(reference,'budget-canonical-atmosphere.wgsl');
  const canonical=await read(directory,'budget-canonical-atmosphere.wgsl'),candidate=await read(directory,'budget-candidate-atmosphere.wgsl');
  assert.ok(canonical.equals(await read(reference,'budget-candidate-atmosphere.wgsl')),'Canonical must be delivered budgeted source');
  assert.equal(window.EngineAtmosphereQueryBudget.build(original.toString(),1e-4),canonical.toString());
  assert.equal(window.EngineAtmosphereQueryBudget.build(original.toString(),1e-4,{reuseQuadrature:true}),candidate.toString());
  assert.notEqual(sha(canonical),sha(candidate));
  const states=[];
  for(const[index,state]of [...current.baseline,...current.states].entries()){
    const old=[...previous.baseline,...previous.states][index];assert.equal(state.name,old.name);assert.equal(state.elevation,old.elevation);
    const name=state.elevation===undefined?'view-'+state.name:'sun-'+state.elevation+'-'+state.name;
    const hdr=await json(directory,'hdr-'+name+'.json');
    assert.equal(hdr.width,512);assert.equal(hdr.height,320);assert.equal(hdr.bytesPerRow,4096);
    assert.equal(hdr.metadata.canonicalSha256,sha(canonical));assert.equal(hdr.metadata.candidateSha256,sha(candidate));
    const [a,b]=await Promise.all(['canonical','candidate'].map(role=>read(directory,'hdr-'+name+'-'+role+'.bin')));
    assert.equal(sha(a),hdr.raw.canonicalSha256);assert.equal(sha(b),hdr.raw.candidateSha256);
    const analysis=analyzeHdrPair({width:512,height:320,bytesPerRow:4096,baseline:a,candidate:b});
    assert.deepEqual(analysis,hdr.analysis);assert.equal(analysis.status,'PASS');
    const frame=await json(directory,'frame-pair-'+name+'.json'),images={};
    assert.equal(frame.schema,3);assert.equal(frame.atmosphereQuadratureReuse,true);
    assert.equal(frame.skyCameraZeroAdmission,undefined);assert.equal(frame.cameraSolarMetadata,undefined);
    assert.deepEqual(frame.firstQualityReplay,{framesPerCohort:4,
      scope:'Separate untimed phase-matched first frame after pipeline switch, not cold startup or all-frame image coverage.'});
    let firstHash;
    for(const c of frame.cohorts){
      images[c.image.name]=await read(directory,c.image.name+'.rgba');
      assert.equal(c.firstImage.name,'first-frame-pair-'+name+'-'+c.index+'-'+c.role);
      const first=await read(directory,c.firstImage.name+'.rgba');assert.equal(first.length,1024*640*4);
      assert.equal(sha(first),c.firstImage.sha256);firstHash??=sha(first);assert.equal(sha(first),firstHash);
      assert.equal(c.firstQualityGpu.length,4);
      for(const g of c.firstQualityGpu){assert.ok(Number.isFinite(g.gpuFrameMs)&&g.gpuFrameMs>0);assert.equal(g.gpuPassTruncated,false);}
    }
    states.push({...validateAtmosphereFramePair(frame,images),hdrExact:a.equals(b),
      deliveredImageExact:(await read(directory,name+'.rgba')).equals(await read(reference,name+'.rgba'))});
  }
  const timeline=await json(directory,'compilation-timeline.json');assert.ok(timeline.events.length>0);
  const starts=new Map();
  for(const event of timeline.events){
    if(event.endMs===undefined){assert.ok(!starts.has(event.id));starts.set(event.id,event);}
    else{const start=starts.get(event.id);assert.ok(start);assert.equal(event.startMs,start.startMs);
      assert.equal(event.status,'resolved');assert.ok(event.endMs>=event.startMs);starts.delete(event.id);}
  }
  assert.equal(starts.size,0);assert.equal(states.length,12);
  return {states,allHdrAccepted:true,allHdrExact:states.every(s=>s.hdrExact),allDeliveredImagesExact:states.every(s=>s.deliveredImageExact),
    pairedCompleteFrameAccepted:states.every(s=>s.accepted),
    limits:'Frozen RHI empirical capture, 3 cohorts/role. HDR once/state, final and phase-matched first RGBA per cohort; no all-frame HDR, browser FPS, cold-cache or native GPU proof.'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  assert.equal(process.argv.length,4);console.log(JSON.stringify(await readQuadratureEvidence(...process.argv.slice(2)),null,2));
}
