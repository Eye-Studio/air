import assert from 'node:assert/strict';
import {buildAerialVolume} from '../../shaders/webgpu/aerial-volume.mjs';
import {createAerialVolumeLayout} from '../../engine/render/aerial-volume-layout.mjs';
import {createAerialVolumeOwner} from '../../rhi/webgpu-aerial-volume.mjs';

/** Explicit pre-renderer QA hook only; no ordinary-host registration. */
export function createAerialVolumeRhiQa({config,maxBytes}={}){
  assert.ok(Number.isSafeInteger(maxBytes)&&maxBytes>0,'Explicit byte budget required');
  const layout=createAerialVolumeLayout({...config,width:1,height:1,maxTextureDimension3D:2048,maxBytes:64*1024**2});
  const normalized=Object.freeze({tilePixels:config.tilePixels,depthSegments:layout.depthSegments,
    farDistance:layout.farDistance,depthScale:layout.depthScale});
  let installed=false,buildCount=0,ownerCount=0,layoutAdaptationCount=0,encodeCount=0;
  function install(window){
    assert.ok(!installed,'QA hook already installed');
    assert.equal(typeof window.EngineAerialField?.build,'function');
    assert.equal(typeof window.EngineWebGPUAerialField?.create,'function');
    const scope=Object.create(window);
    Object.defineProperty(scope,'EngineAerialField',{value:Object.freeze({...window.EngineAerialField})});
    const previousField=window.EngineAerialField,previousOwner=window.EngineWebGPUAerialField;
    window.EngineAerialField=Object.freeze({...previousField,build(source){
      const graph=buildAerialVolume(scope,source,normalized);
      assert.deepEqual(graph.volumeConfig,normalized);
      const selector=scope.EngineWgslModuleSelector;
      const masked=selector.maskStageComments(graph.producer);
      assert.equal([...masked.matchAll(/\bfn\s+aerialVolumeMain\s*\(/g)].length,1);
      assert.ok(!/\bfn\s+aerialFieldMain\s*\(/.test(masked));
      const range=selector.functionRange(graph.producer,'aerialVolumeMain');
      assert.ok(range&&graph.producer.slice(range.start,range.end)===range.text);
      const producer=graph.producer.slice(0,range.start)+range.text.replace('fn aerialVolumeMain(', 'fn aerialFieldMain(')+graph.producer.slice(range.end);
      buildCount++;return Object.freeze({...graph,producer});
    }});
    window.EngineWebGPUAerialField=Object.freeze({...previousOwner,create({device}){
      const owner=createAerialVolumeOwner({device,maxBytes});ownerCount++;
      return Object.freeze({encode(options){const result=owner.encode({...options,runtime:{...options.runtime,volumeConfig:normalized}});encodeCount++;return result;},
        dispose(){return owner.dispose();}});
    }});
    installed=true;
  }
  function adaptBindGroupLayoutDescriptor(desc){
    assert.ok(installed,'Install QA hook before adapting layouts');
    const entries=Array.from(desc.entries??[]),target=entries.find(e=>e.binding===10&&e.storageTexture?.format==='rgba32float');
    if(!target)return desc;
    const bindings=entries.map(e=>e.binding).sort((a,b)=>a-b);
    const producer=JSON.stringify(bindings)==='[0,2,10]';
    assert.ok(producer||JSON.stringify(bindings)==='[0,1,2,3,5,9,10]','Unexpected aerial field layout');
    for(const entry of entries){
      assert.deepEqual(Object.keys(entry).sort(),['binding','storageTexture','visibility']);
      assert.equal(entry.visibility,4);
      const texture=entry.storageTexture;
      assert.ok(Object.keys(texture).every(k=>['access','format','viewDimension'].includes(k)));
      assert.equal(texture.viewDimension??'2d','2d');
      assert.equal(texture.format,entry.binding===0||entry.binding===10?'rgba32float':'rgba16float');
      assert.equal(texture.access,entry.binding===10?(producer?'write-only':'read-only'):entry.binding===5?'write-only':'read-only');
    }
    layoutAdaptationCount++;
    return {...desc,entries:entries.filter(e=>!producer||e.binding===10).map(e=>({...e,storageTexture:{...e.storageTexture,
      ...(e.binding===10?{viewDimension:'3d'}:{})}}))};
  }
  return Object.freeze({install,adaptBindGroupLayoutDescriptor,
    receipt:()=>Object.freeze({qaOnly:true,defaultActivated:false,installCount:Number(installed),buildCount,layoutAdaptationCount,ownerCount,
      encodeCount,producerCount:encodeCount,resolveCount:encodeCount,
      config:normalized,scope:'Source/layout QA adapter only; no performance or runtime acceptance'})});
}
