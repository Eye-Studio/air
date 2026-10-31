import {createSolarPixelWitness} from './solar-pixel-witness.mjs';

export function readSolarPixelWitnessRequest(location) {
  const params=new URLSearchParams(location?.search ?? '');
  if(!['localhost','127.0.0.1','[::1]'].includes(location?.hostname)
    ||params.get('framePerf')!=='1'||params.get('solarSkyCompare')!=='1')return null;
  const value=params.get('solarSkyWitness');
  if(value===null)return null;
  if(!/^(0|[1-9]\d{0,4}),(0|[1-9]\d{0,4})$/.test(value))throw RangeError('Solar witness requires x,y pixel coordinates');
  const [x,y]=value.split(',').map(Number);return Object.freeze({x,y});
}

/** Same-frame private Specular replay. Both arms read the identical primary,
 * direct-light and Glass outputs; only one Solar leaf differs. Never publishes
 * to presentation/history. Scratch and output retirement are capture-owned.
 */
export function createSolarSkyPairOwner({device, witness = null, witnessRequest = null, witnessResources = null}) {
  if(witnessRequest!==null){
    if(witness!==null)throw TypeError('Only one Solar witness owner');
    witness=createSolarPixelWitness({device,...witnessRequest,resources:witnessResources});
  }
  if(witness !== null && (typeof witness.observer !== 'function' || typeof witness.read !== 'function'
    || typeof witness.dispose !== 'function'))throw TypeError('Solar pixel witness owner required');
  let transport=null,closed=false,sources=null;
  return Object.freeze({
    encode({encoder,runtime,sceneBindGroup,views,targetWidth,targetHeight,viewWidth,viewHeight,viewOffsetX=0,baselineView,candidateView}) {
      if(closed||transport)throw Error('Solar comparison owner is single-use');
      if(!runtime?.baseline||!runtime.candidate||typeof runtime.createTransport!=='function'
        ||!runtime.baseline.specularSolarLighting||!runtime.candidate.specularSolarLighting
        ||runtime.baseline.specularSolarLighting===runtime.candidate.specularSolarLighting
        ||!views?.litColorView||!views.fxScratchView)throw TypeError('Prepared Solar comparison runtime required');
      const keys=Object.keys(runtime.baseline);
      if(keys.length!==Object.keys(runtime.candidate).length||keys.some(key=>key!=='specularSolarLighting'
        &&runtime.baseline[key]!==runtime.candidate[key]))throw Error('Solar comparison changed another pipeline');
      if(witness){
        if(viewOffsetX!==0||viewWidth!==targetWidth)throw Error('Solar pixel witness currently requires mono view');
        if(typeof runtime.sources?.baseline!=='string'||typeof runtime.sources?.candidate!=='string')throw TypeError('Exact Solar sources required for witness');
        sources=Object.freeze({...runtime.sources});
      }
      transport=witness ? runtime.createTransport(targetWidth,targetHeight,{diagnosticCopySource:true})
        : runtime.createTransport(targetWidth,targetHeight);
      if(!transport?.encode||!transport.beginFrame||!transport.dispose)throw TypeError('Private Specular transport required');
      transport.beginFrame();
      for(const [arm,pipelines,output] of [['baseline',runtime.baseline,baselineView],['candidate',runtime.candidate,candidateView]]){
        const group=device.createBindGroup({layout:pipelines.specularSolarLighting.getBindGroupLayout(1),entries:[
          ...[0,1,2,3].map(binding=>({binding,resource:views[`gbufHit${binding}View`]})),
          {binding:4,resource:views.litColorView},{binding:8,resource:views.fxScratchView},{binding:9,resource:output},
        ]});
        const args=[encoder,pipelines,sceneBindGroup,group,viewWidth,viewHeight,0];
        if(witness)args.push({afterStage:meta=>witness.observer(arm,encoder,meta)});
        transport.encode(...args);
      }
    },
    // The caller must submit (or discard) the encoder before reading/disposing.
    async readWitness(){
      if(closed||!transport||!witness)throw Error('Solar witness unavailable');
      const result=await witness.read();if(closed)throw Error('Solar witness closed');
      return Object.freeze({...result,sources});
    },
    dispose(){if(closed)return;closed=true;transport?.dispose();transport=null;witness?.dispose();},
  });
}
