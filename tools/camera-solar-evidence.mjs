import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {analyzeHdrPair} from '../engine/render/hdr-pair-error.mjs';
import {validateAtmosphereFramePair} from './atmosphere-budget-evidence.mjs';
import {readRocketSunElevationCapture} from './rocket-sun-elevation-evidence.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
export function validateCameraSolarMetadata(bytes,role){
  assert.ok(['canonical','candidate'].includes(role));assert.equal(bytes.length,16);
  const values=Array.from({length:4},(_,i)=>bytes.readFloatLE(i*4));
  assert.ok(values.every(Number.isFinite));
  assert.deepEqual(values.slice(1),[0,0,role==='candidate'?1:0]);
  if(role==='canonical')assert.equal(values[0],0,'Canonical producer must remain suppressed');
  return values[0];
}

/** Read retained bytes independently; summary PASS fields are not acceptance. */
export async function readCameraSolarEvidence(directory,referenceDirectory){
  const root=resolve(directory),reference=resolve(referenceDirectory);
  const read=(base,file)=>readFile(resolve(base,'probe',file));
  const json=async(base,file)=>JSON.parse(await read(base,file));
  const [current,previous]=await Promise.all([root,reference].map(p=>readRocketSunElevationCapture(p,{budgeted:true})));
  const settings=await json(root,'input-settings.json');assert.equal(settings.cameraSolarMetadata,true);
  delete settings.cameraSolarMetadata;
  assert.deepEqual(settings,await json(reference,'input-settings.json'),'Delivered physical/render settings unchanged');
  for(const file of ['global-relief.bin','fixture.json'])assert.ok((await read(root,file)).equals(await read(reference,file)),file);
  const original=await read(root,'camera-solar-canonical-direct.wgsl'),candidate=await read(root,'camera-solar-candidate-direct.wgsl');
  assert.notEqual(sha(original),sha(candidate));
  assert.ok(!original.includes('var<uniform> cameraSolarMetadata: vec4f;'));
  assert.ok(candidate.includes('var<uniform> cameraSolarMetadata: vec4f;'));
  const states=[];
  for(const [i,state]of [...current.baseline,...current.states].entries()){
    const prior=[...previous.baseline,...previous.states][i];
    assert.equal(state.name,prior.name);assert.equal(state.elevation,prior.elevation);
    const name=state.elevation===undefined?'view-'+state.name:'sun-'+state.elevation+'-'+state.name;
    const report=await json(root,'frame-pair-'+name+'.json'),images={};assert.equal(report.cameraSolarMetadata,true);
    let baseline;const hdr=[];
    for(const cohort of report.cohorts){
      images[cohort.image.name]=await read(root,cohort.image.name+'.rgba');
      const h=cohort.hdr;assert.equal(h.name,'solar-pair-'+name+'-'+cohort.index+'-'+cohort.role);
      assert.equal(h.variant,cohort.role);assert.equal(h.width,512);assert.equal(h.height,320);assert.equal(h.bytesPerRow,4096);
      const bytes=await read(root,h.name+'.hdr.bin'),metadata=await read(root,h.name+'.metadata.bin');
      assert.equal(bytes.length,4096*320);assert.equal(sha(bytes),h.sha256);assert.equal(sha(metadata),h.metadataSha256);
      const opticalDepth=validateCameraSolarMetadata(metadata,cohort.role);
      baseline??=bytes;
      const analysis=analyzeHdrPair({width:512,height:320,bytesPerRow:4096,baseline,candidate:bytes});
      assert.equal(analysis.status,'PASS');
      assert.deepEqual(report.hdrAnalyses[cohort.index],{index:cohort.index,role:cohort.role,analysis});
      hdr.push({index:cohort.index,exact:baseline.equals(bytes),opticalDepth});
    }
    const timing=validateAtmosphereFramePair(report,images);
    const displayedBefore=await read(reference,name+'.rgba'),displayedAfter=await read(root,name+'.rgba');
    states.push({...timing,hdr,deliveredImageExact:displayedBefore.equals(displayedAfter)});
  }
  assert.equal(states.length,12);
  return {states,allHdrAccepted:true,allHdrExact:states.every(s=>s.hdr.every(h=>h.exact)),
    pairedCompleteFrameAccepted:states.every(s=>s.accepted),allDeliveredImagesExact:states.every(s=>s.deliveredImageExact),
    limits:'Frozen single-device full-RHI ABBAAB, delivered atmosphere budget active in both roles. Not ordinary-browser FPS, dynamic exposure, native, XR or universal numerical proof.'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  assert.equal(process.argv.length,4);
  console.log(JSON.stringify(await readCameraSolarEvidence(...process.argv.slice(2)),null,2));
}
