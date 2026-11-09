import assert from 'node:assert/strict';
import {restorePreSunLensHost} from './sun-lens-host-revision.mjs';

// Reviewed against git diff HEAD -- rhi/webgpu.js. Historical authentication
// only: never remove arbitrary ranges or change the archived receipt hashes.
export const STATIC_SUN_SHADOW_HOST_REVERSALS = Object.freeze([
  ['      uploadRigidMesh(mesh,{colorURL,flipY=false,repeatTexture=false}={}){','      uploadRigidMesh(mesh,{colorURL,flipY=false}={}){'],
  ["        if(typeof colorURL!=='string'||!colorURL||typeof flipY!=='boolean'||typeof repeatTexture!=='boolean')throw TypeError('Rigid atlas URL, flipY and repeatTexture required');",
   "        if(typeof colorURL!=='string'||!colorURL||typeof flipY!=='boolean')throw TypeError('Rigid atlas URL and flipY required');"],
  ["          const sampler=device.createSampler({minFilter:'linear',magFilter:'linear',mipmapFilter:'linear',maxAnisotropy:8,\n            addressModeU:repeatTexture?'repeat':'clamp-to-edge',addressModeV:repeatTexture?'repeat':'clamp-to-edge'});",
   "          const sampler=device.createSampler({minFilter:'linear',magFilter:'linear',mipmapFilter:'linear',maxAnisotropy:8});"],
  ['    staticSunShadows = false,\n', ''],
  ["    if (typeof staticSunShadows !== 'boolean') throw TypeError('Static Sun shadow capability must be boolean');\n", ''],
  [`    let staticSunPass=null,staticSunPreparation=null,staticSunCaster=null,staticSunSnapshot=null;
    function ensureForestSunMap(viewFrame,commandEncoder){
      if(staticSunPass&&!staticSunSnapshot&&viewFrame.enableSun>0.5&&viewFrame.enableShadows>0.5){
        const projection=window.EngineStaticSunShadow.frame({...staticSunCaster,worldSun:viewFrame.sunDir});
        staticSunSnapshot=staticSunPass.encode(commandEncoder,{geometry:staticSunCaster.geometry,frame:projection});
      }
    }
    function sunReceiver(view,volume,viewFrame){
      if(!staticSunSnapshot||!staticSunCaster)return undefined;
      const receiver=window.EngineStaticSunShadow.receiver({shadow:staticSunSnapshot,
        anchor:staticSunCaster.anchor,axes:staticSunCaster.axes,
        inputOrigin:volume?volume.center:view.renderOrigin,
        inputOffset:volume?[0,0,0]:view.camPos??{x:0,y:0,z:0},
        ...(volume?{inputBasis:volume.axes.map((axis,i)=>axis.map(v=>v*volume.radii[i]))}:{}),
        enabled:viewFrame.enableShadows>0.5&&viewFrame.enableSun>0.5});
      return{view:staticSunSnapshot.view,receiver};
    }
`, ''],
  ['        attempt(() => { staticSunPass?.discard(encoder);staticSunSnapshot=null; });\n', ''],
  ['        if (!frameSubmitted) { staticSunPass?.discard(encoder);staticSunSnapshot=null; }\n', ''],
  ['rigidPreparation,rocketPlumePreparation,localFogPreparation,staticSunPreparation,...rigidUploads',
    'rigidPreparation,rocketPlumePreparation,localFogPreparation,...rigidUploads'],
  ['          await staticSunPass?.dispose();\n', ''],
  ['        staticSunPass?.beginFrame();staticSunSnapshot=null;\n', ''],
  [`        if(!localFogPreparation)localFogPreparation=onStage('Local fog',async()=>{
          const fog=await window.EngineLocalFog.create(device,{staticSunShadows});let atmosphere=null;
          try{
            if(staticSunShadows)atmosphere=await onStage('Raster atmosphere',()=>window.EngineLateRasterAtmosphere.create(device,{root:window,maxSpheres}));
            return {...fog,atmosphere,async dispose(){await fog.dispose();atmosphere?.dispose();}};
          }catch(error){await fog.dispose();atmosphere?.dispose();throw error;}
        });`,
    "        if(!localFogPreparation)localFogPreparation=onStage('Local fog',()=>window.EngineLocalFog.create(device));"],
  [`        if(localFogPass.atmosphere&&frame.rigidComposed&&frame.enableAtmosphere>0.5){
          targets.copyLateRasterAtmosphereInput(encoder,viewport);
          const record=frame.proCharacterOutput;
          localFogPass.atmosphere.encode(encoder,{sceneGroup:proSceneBindGroups[record.viewSlot],
            targetGroup:proBufferBindGroups.atmosphere,width:record.viewWidth,height:record.viewHeight});
        }
`, ''],
  [`          sourceRadiance:[0,0,0],sunShadow:sunReceiver(view,volume,frame)});
      },
      async prepareStaticSunShadows(meshes,{anchor,axes,bounds,volume}){
        mutableRigidResources();
        if(!staticSunShadows||!rigidPass||staticSunPreparation)throw Error('Static Sun shadow preparation unavailable or already started');
        if(!Array.isArray(meshes)||meshes.length<1||meshes.length>16)throw TypeError('Static Sun shadow requires1..16 meshes');
        const caster={anchor:{...anchor},axes:axes.map(a=>Array.from(a)),
          bounds:{min:Array.from(bounds.min),max:Array.from(bounds.max)},geometry:meshes.map(m=>rigidPass.shadowGeometry(m))};
        window.EngineStaticSunShadow.frame({...caster,worldSun:caster.axes[1]});
        staticSunPreparation=onStage('Static Sun shadow',()=>window.EngineStaticSunShadow.create(device));
        const created=await staticSunPreparation;
        if(disposed){await created.dispose();throw Error('Static Sun shadow closed during preparation');}
        try{
          await characterPass?.prepareForestLighting();
          if(disposed)throw Error('Forest character closed during preparation');
          caster.volume=volume?Object.freeze({...volume,center:Object.freeze([...volume.center]),
            axes:Object.freeze(volume.axes.map(a=>Object.freeze([...a]))),radii:Object.freeze([...volume.radii])}):null;
        }catch(error){await created.dispose();throw error;}
        staticSunCaster=caster;staticSunPass=created;
`, '          sourceRadiance:[0,0,0]});\n'],
  ["        if(!rigidPreparation)rigidPreparation=onStage('Rigid surface',()=>window.EngineRigidPro.create(device,{staticSunShadows}));",
    "        if(!rigidPreparation)rigidPreparation=onStage('Rigid surface',()=>window.EngineRigidPro.create(device));"],
  ['      drawRigidSurfaces(draws,viewport,view){', '      drawRigidSurfaces(draws,viewport){'],
  [`        ensureForestSunMap(frame,encoder);
        const sunShadow=sunReceiver(view,undefined,frame);
`, ''],
  ['      drawCharacter(drawState, viewport, lighting, shadow = null, timings = null, view = null) {',
   '      drawCharacter(drawState, viewport, lighting, shadow = null, timings = null) {'],
  [`        let forestLighting=null;
        if(view&&staticSunCaster&&characterPass.forestLightingReady()){
          ensureForestSunMap(frame,encoder);
          forestLighting={view:staticSunSnapshot?.view,packet:window.EngineForestCharacterLighting.pack({
            shadow:staticSunSnapshot,...staticSunCaster,view,sunDir:frame.sunDir,
            shadows:frame.enableSun>0.5&&frame.enableShadows>0.5,fog:frame.enableSun>0.5&&frame.enableAtmosphere>0.5})};
          if(!(frame.enableSun>0.5))lighting={...lighting,rawDirectSun:0};
        }
`, ''],
  ['          timings,\n          forestLighting,\n', '          timings,\n'],
  ['          depthView:targets.state.characterDepthView,clearDepth:i===0,sunShadow});',
    '          depthView:targets.state.characterDepthView,clearDepth:i===0});'],
  [`        catch (error) { staticSunPass?.discard(encoder);staticSunSnapshot=null; localFogPass?.discard(encoder); proPipelines.discardSkyIndirect?.(encoder); targets.abortAerialComparison?.(error); abortTransmissionSample(); exposureMeter?.abort(encoder); characterPass?.abort?.(encoder); abortOpticalView(); abortOpticalCharacterInputs(); if (dofOwner?.getStatus().frameOpen) dofOwner.discardFrame(); if (dofHistory?.frameOpen) dofHistory.discardFrame(); throw error; }
        if(staticSunSnapshot){
          staticSunPass.afterSubmit(encoder).catch(error=>{if(!disposed)console.error('Static Sun shadow retirement failed:',error);});
          staticSunSnapshot=null;
        }
`, '        catch (error) { localFogPass?.discard(encoder); proPipelines.discardSkyIndirect?.(encoder); targets.abortAerialComparison?.(error); abortTransmissionSample(); exposureMeter?.abort(encoder); characterPass?.abort?.(encoder); abortOpticalView(); abortOpticalCharacterInputs(); if (dofOwner?.getStatus().frameOpen) dofOwner.discardFrame(); if (dofHistory?.frameOpen) dofHistory.discardFrame(); throw error; }\n'],
].map(Object.freeze));

const markers = /\b(?:staticSunShadows|staticSunPass|staticSunPreparation|staticSunCaster|staticSunSnapshot|sunReceiver|prepareStaticSunShadows|EngineStaticSunShadow|EngineLateRasterAtmosphere|copyLateRasterAtmosphereInput)\b/;

export function restorePreStaticSunShadowHost(source) {
  if (typeof source !== 'string' && !Buffer.isBuffer(source)) throw new TypeError('Host source string or Buffer required');
  source = restorePreSunLensHost(source);
  if (!markers.test(source)) return source;
  for (const [after, before] of STATIC_SUN_SHADOW_HOST_REVERSALS) {
    assert.equal(source.split(after).length, 2, `Unreviewed static Sun shadow host shape: ${after.split('\n')[0]}`);
    source = source.replace(after, before);
  }
  assert.doesNotMatch(source, markers, 'Unreviewed static Sun shadow host remainder');
  return source;
}
