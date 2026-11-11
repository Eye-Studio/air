import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readFile as readAsync} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import vm from 'node:vm';
import {analyzeHdrPair} from '../engine/render/hdr-pair-error.mjs';
import {readRocketSunElevationCapture} from './rocket-sun-elevation-evidence.mjs';
import {validateAtmosphereFramePair} from './atmosphere-budget-evidence.mjs';
const context={window:{}};
vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),context);
const selector=context.window.EngineWgslModuleSelector,sha=b=>createHash('sha256').update(b).digest('hex');
const transmission=`  var sunViewTransmittance = vec3f(1.0);
  if (u.atmosphereParams.z > 0.5) {
    let sunViewOd = opticalDepthToSun(uCamPos() + localUp * SURFACE_RAY_BIAS, sunDir, atmosphereRadiusForSun, scaleHeightForSun);
    let betaR = vec3f(5.802e-6, 13.558e-6, 33.100e-6) * u.atmosphereParams.w;
    let betaM = vec3f(5.000e-6) * u.atmosphereParams.w;
    if (sunViewOd < 0.0) {
      sunViewTransmittance = vec3f(0.0);
    } else {
      sunViewTransmittance = exp(-(betaR + betaM * 0.35) * sunViewOd);
    }
  }
  let sunViewLuma = dot(sunViewTransmittance, vec3f(0.299, 0.587, 0.114));
`;
const oldGlare='  let sunGlare = (core + veil + skirt) * visibilityGlow * apertureGlow * glowSetting * airGlowAttenuation * sunViewLuma;';
export function validateZeroCameraSource(canonical,candidate){
  assert.ok(!canonical.includes('sunGlareBase'));let expected=canonical,count=0;
  const ranges=[];
  for(const name of ['getSkyColorInternal','getPrimarySkyColorFromProMiss'])
    if(new RegExp('\\bfn '+name+'\\(').test(canonical))ranges.push(selector.functionRange(canonical,name));
  for(const range of ranges.sort((a,b)=>b.start-a.start)){
    assert.equal(range.text.split(transmission).length,2);assert.equal(range.text.split(oldGlare).length,2);
    const moved=transmission.replace('  if (u.atmosphereParams.z > 0.5) {',
      '  // Exact zero only: retain every nonzero disk and glare contribution.\n  if (u.atmosphereParams.z > 0.5 && (disk != 0.0 || sunGlareBase != 0.0)) {');
    const block='  let sunGlareBase = (core + veil + skirt) * visibilityGlow * apertureGlow * glowSetting * airGlowAttenuation;\n'
      +moved+'  let sunGlare = sunGlareBase * sunViewLuma;';
    const body=range.text.replace(transmission,'').replace(oldGlare,block);
    expected=expected.slice(0,range.start)+body+expected.slice(range.end);count++;
  }
  assert.ok(count>0);assert.equal(candidate,expected,'Only reviewed exact-zero camera query relocation may differ');return count;
}
export async function readSkyCameraZeroEvidence(directory,referenceDirectory){
  const read=(root,name)=>readAsync(resolve(root,'probe',name));
  const json=async(root,name)=>JSON.parse(await read(root,name));
  const [current,previous]=await Promise.all([directory,referenceDirectory].map(p=>readRocketSunElevationCapture(p,{budgeted:true})));
  const settings=await json(directory,'input-settings.json');assert.equal(settings.skyCameraZeroAdmission,true);
  const inclusive=settings.skyCameraZeroLongFramePair===true;
  if(settings.skyCameraZeroLongFramePair!==undefined)assert.equal(settings.skyCameraZeroLongFramePair,true);
  delete settings.skyCameraZeroLongFramePair;delete settings.skyCameraZeroAdmission;
  assert.deepEqual(settings,await json(referenceDirectory,'input-settings.json'));
  for(const file of ['global-relief.bin','fixture.json'])assert.ok((await read(directory,file)).equals(await read(referenceDirectory,file)));
  const programs=await json(directory,'zero-camera-pipelines.json');assert.ok(programs.length>0);
  for(const [index,p]of programs.entries()){
    assert.equal(p.index,index);
    const [a,b]=await Promise.all(['canonical','candidate'].map(role=>read(directory,'zero-camera-'+index+'-'+role+'.wgsl')));
    assert.equal(sha(a),p.canonicalSha256);assert.equal(sha(b),p.candidateSha256);
    validateZeroCameraSource(a.toString(),b.toString());
    assert.ok(!(await json(directory,'zero-camera-'+index+'-compilation.json')).some(m=>m.type==='error'));
  }
  const states=[];
  for(const [index,s]of [...current.baseline,...current.states].entries()){
    const old=[...previous.baseline,...previous.states][index];assert.equal(s.name,old.name);assert.equal(s.elevation,old.elevation);
    const name=s.elevation===undefined?'view-'+s.name:'sun-'+s.elevation+'-'+s.name;
    const frame=await json(directory,'frame-pair-'+name+'.json'),images={};
    assert.equal(frame.schema,inclusive?3:1);assert.equal(frame.skyCameraZeroAdmission,true);assert.equal(frame.cameraSolarMetadata,undefined);
    let baseline;
    let firstBaseline,firstImageSha;
    if(inclusive)assert.deepEqual(frame.firstQualityReplay,{framesPerCohort:4,
      scope:'Separate untimed phase-matched first frame after pipeline switch, not cold startup or all-frame image coverage.'});
    for(const c of frame.cohorts){
      images[c.image.name]=await read(directory,c.image.name+'.rgba');const h=c.hdr;
      assert.equal(h.zeroAdmission,true);assert.equal(h.variant,c.role);assert.equal(h.width,512);assert.equal(h.height,320);assert.equal(h.bytesPerRow,4096);
      const hdr=await read(directory,h.name+'.hdr.bin');assert.equal(hdr.length,4096*320);assert.equal(sha(hdr),h.sha256);baseline??=hdr;
      const analysis=analyzeHdrPair({width:512,height:320,bytesPerRow:4096,baseline,candidate:hdr});
      assert.deepEqual(frame.hdrAnalyses[c.index],{index:c.index,role:c.role,analysis});assert.equal(analysis.status,'PASS');
      if(inclusive){
        assert.equal(c.firstQualityGpu.length,4);
        for(const g of c.firstQualityGpu){assert.ok(Number.isFinite(g.gpuFrameMs)&&g.gpuFrameMs>0);assert.equal(g.gpuPassTruncated,false);}
        assert.equal(c.firstImage.name,'first-frame-pair-'+name+'-'+c.index+'-'+c.role);
        const display=await read(directory,c.firstImage.name+'.rgba');assert.equal(display.length,1024*640*4);
        assert.equal(sha(display),c.firstImage.sha256);firstImageSha??=sha(display);assert.equal(sha(display),firstImageSha);
        const f=c.firstHdr;assert.equal(f.name,'first-solar-pair-'+name+'-'+c.index+'-'+c.role);
        assert.equal(f.zeroAdmission,true);assert.equal(f.variant,c.role);
        const first=await read(directory,f.name+'.hdr.bin');assert.equal(first.length,4096*320);assert.equal(sha(first),f.sha256);firstBaseline??=first;
        const firstAnalysis=analyzeHdrPair({width:512,height:320,bytesPerRow:4096,baseline:firstBaseline,candidate:first});
        assert.deepEqual(frame.firstHdrAnalyses[c.index],{index:c.index,role:c.role,analysis:firstAnalysis});assert.equal(firstAnalysis.status,'PASS');
      }
    }
    states.push({...validateAtmosphereFramePair(frame,images),deliveredImageExact:(await read(directory,name+'.rgba')).equals(await read(referenceDirectory,name+'.rgba'))});
  }
  assert.equal(states.length,12);
  return {programs,states,inclusive,allHdrAccepted:true,allDeliveredImagesExact:states.every(s=>s.deliveredImageExact),
    pairedCompleteFrameAccepted:states.every(s=>s.accepted),limits:'Frozen full-RHI all-affected-pipeline ABBAAB only. No browser FPS, native GPU, startup or invalid-input universal proof.'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  assert.equal(process.argv.length,4);console.log(JSON.stringify(await readSkyCameraZeroEvidence(...process.argv.slice(2)),null,2));
}
