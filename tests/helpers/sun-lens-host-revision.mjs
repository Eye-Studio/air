import assert from 'node:assert/strict';
import {restorePreForestGrassHost} from './forest-grass-host-revision.mjs';

// Historical byte authentication only; never requalify earlier GPU captures.
export function restorePreSunLensHost(source){
 source=restorePreForestGrassHost(source);
 if(!/sunLensOwner|sunLensBindGroup|sunLensTransmission/.test(source))return source;
 const pairs=[
  ['      hasForestCharacterLighting(){return !disposed&&!!staticSunCaster&&characterPass?.forestLightingReady()===true;},\n',''],
  ['    let localFogPass=null,localFogPreparation=null,sunLensOwner=null;','    let localFogPass=null,localFogPreparation=null;'],
  ['      sunLensTransmission: staticSunShadows,\n',''],
  ['    sunLensOwner=proPipelines.sunLensLayout?window.EngineSunLensTransmission.create(device,proPipelines.sunLensLayout):null;\n',''],
  ['viewOffsetX = 0, sunLensBindGroup } = record;','viewOffsetX = 0 } = record;'],
  ['outputBindGroup: dofOutputBindGroup.source, sunLensBindGroup });','outputBindGroup: dofOutputBindGroup.source });'],
  ['outputBindGroup: outputBinding, sunLensBindGroup });','outputBindGroup: outputBinding });'],
  ['            sunLensBindGroup:sunLensOwner?.prepare(viewSlot,{view,frame,volume:staticSunCaster?.volume??null}),\n',''],
  ['            sunLensBindGroup:proDispatch.sunLensBindGroup,\n',''],
 ];
 for(const [after,before]of pairs){assert.equal(source.split(after).length,2,'Unreviewed Sun lens host boundary: '+after);source=source.replace(after,before);}
 const dispose='        sunLensOwner?.dispose();\n';assert.equal(source.split(dispose).length,3);
 source=source.replaceAll(dispose,'');
 assert.doesNotMatch(source,/sunLensOwner|sunLensBindGroup|sunLensTransmission|EngineSunLensTransmission/);
 return source;
}
