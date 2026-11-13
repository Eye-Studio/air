import {buildPlanetHeightEnvelopes} from './planet-height-envelope.mjs';
import {geographicShellBox} from './geographic-shell-box.mjs';

/** Immutable CPU reference-field producer. Full point ranges deliberately
 * over-cover unknown support/weight correlations; no GPU certificate. */
export function createReliefGeographicBoxProducer(packet,{bodyRadius,bodyCenter=[0,0,0],renderOrigin=[0,0,0],projectionAxes}={}){
  // Validate geometry before allocating source hierarchies.
  geographicShellBox({latitude:[0,0],longitude:[0,0],height:[0,0],bodyRadius,bodyCenter,renderOrigin,projectionAxes});
  const axes=projectionAxes?.map(axis=>axis.slice());
  const envelopes=buildPlanetHeightEnvelopes(packet),center=bodyCenter.slice(),origin=renderOrigin.slice();
  const fineTile=envelopes.components.fine?[packet[11],packet[12]]:null;
  for(const frame of Object.values(envelopes.frames))if(frame[3]!==bodyRadius)throw RangeError('Point/body radius mismatch');
  const rectangle=(x0,y0,x1,y1)=>({x0:Math.floor(x0),y0:Math.floor(y0),x1:Math.floor(x1)+2,y1:Math.floor(y1)+2});
  const whole=name=>{const g=envelopes.components[name];return {x0:0,y0:0,x1:g.width,y1:g.height};};
  return Object.freeze({sourceCoverageCertified:false,gpuCertified:false,
    build({latitude,longitude,rows,columns,maxCells=4096}={}){
      geographicShellBox({latitude,longitude,height:[0,0],bodyRadius,bodyCenter:center,renderOrigin:origin});
      if(!Number.isSafeInteger(rows)||!Number.isSafeInteger(columns)||rows<1||columns<1
        ||!Number.isSafeInteger(maxCells)||maxCells<1||maxCells>4096||rows*columns>maxCells)
        throw RangeError('Bounded geographic cells required');
      const boxes=[];let nodesVisited=0;
      for(let y=0;y<rows;y++)for(let x=0;x<columns;x++){
        const lat=[latitude[0]+(latitude[1]-latitude[0])*y/rows,latitude[0]+(latitude[1]-latitude[0])*(y+1)/rows];
        const lon=[longitude[0]+(longitude[1]-longitude[0])*x/columns,longitude[0]+(longitude[1]-longitude[0])*(x+1)/columns];
        const g=envelopes.components.parent;
        const parentRect=rectangle((lon[0]+180)/360*g.width-.5,(90-lat[1])/180*g.height-.5,
          (lon[1]+180)/360*g.width-.5,(90-lat[0])/180*g.height-.5);
        let fineRect=null;
        if(fineTile){
          const west=fineTile[0]*5-180,north=90-fineTile[1]*5;
          for(let wrap=-3;wrap<=3;wrap++){
            const left=Math.max(lon[0],west+wrap*360),right=Math.min(lon[1],west+10+wrap*360);
            const bottom=Math.max(lat[0],north-10),top=Math.min(lat[1],north);
            if(left>right||bottom>top)continue;
            const r=rectangle((left-west-wrap*360)*60+.5,(north-top)*60+.5,
              (right-west-wrap*360)*60+.5,(north-bottom)*60+.5);
            fineRect=fineRect?{x0:Math.min(fineRect.x0,r.x0),y0:Math.min(fineRect.y0,r.y0),x1:Math.max(fineRect.x1,r.x1),y1:Math.max(fineRect.y1,r.y1)}:r;
          }
        }
        const result=envelopes.query({parentRect,fineRect,fineWeight:fineRect?[0,1]:[0,0],
          actorRect:envelopes.components.actor?whole('actor'):undefined,
          cameraRect:envelopes.components.camera?whole('camera'):undefined});
        nodesVisited+=result.nodesVisited;
        const height=[result.min,result.max];
        boxes.push(Object.freeze({...geographicShellBox({latitude:lat,longitude:lon,height,bodyRadius,bodyCenter:center,renderOrigin:origin,projectionAxes:axes}),
          latitude:Object.freeze(lat),longitude:Object.freeze(lon),height:Object.freeze(height)}));
      }
      return Object.freeze({boxes:Object.freeze(boxes),nodesVisited,sourceCoverageCertified:false,gpuCertified:false,
        scope:'Supported v1/v3/v4 reference height algebra and spherical cells only. No rounded WGSL, explicit terrain/basin, object, ray-domain or complete world coverage certificate.'});
    },
  });
}
