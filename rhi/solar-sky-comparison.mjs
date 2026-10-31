/** Same-frame private Specular replay. Both arms read the identical primary,
 * direct-light and Glass outputs; only one Solar leaf differs. Never publishes
 * to presentation/history. Scratch and output retirement are capture-owned.
 */
export function createSolarSkyPairOwner({device}) {
  let transport=null,closed=false;
  return Object.freeze({
    encode({encoder,runtime,sceneBindGroup,views,targetWidth,targetHeight,viewWidth,viewHeight,baselineView,candidateView}) {
      if(closed||transport)throw Error('Solar comparison owner is single-use');
      if(!runtime?.baseline||!runtime.candidate||typeof runtime.createTransport!=='function'
        ||!runtime.baseline.specularSolarLighting||!runtime.candidate.specularSolarLighting
        ||runtime.baseline.specularSolarLighting===runtime.candidate.specularSolarLighting
        ||!views?.litColorView||!views.fxScratchView)throw TypeError('Prepared Solar comparison runtime required');
      const keys=Object.keys(runtime.baseline);
      if(keys.length!==Object.keys(runtime.candidate).length||keys.some(key=>key!=='specularSolarLighting'
        &&runtime.baseline[key]!==runtime.candidate[key]))throw Error('Solar comparison changed another pipeline');
      transport=runtime.createTransport(targetWidth,targetHeight);
      if(!transport?.encode||!transport.beginFrame||!transport.dispose)throw TypeError('Private Specular transport required');
      transport.beginFrame();
      for(const [pipelines,output] of [[runtime.baseline,baselineView],[runtime.candidate,candidateView]]){
        const group=device.createBindGroup({layout:pipelines.specularSolarLighting.getBindGroupLayout(1),entries:[
          ...[0,1,2,3].map(binding=>({binding,resource:views[`gbufHit${binding}View`]})),
          {binding:4,resource:views.litColorView},{binding:8,resource:views.fxScratchView},{binding:9,resource:output},
        ]});
        transport.encode(encoder,pipelines,sceneBindGroup,group,viewWidth,viewHeight,0);
      }
    },
    dispose(){if(closed)return;closed=true;transport?.dispose();transport=null;},
  });
}
