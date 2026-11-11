import {buildHeightEnvelope,composeHeightEnvelope,outwardFloat32Interval} from './height-envelope.mjs';

const require=(ok,message)=>{if(!ok)throw RangeError('Planet height envelope: '+message);};
const weight=(value,name)=>{
  require(Array.isArray(value)&&value.length===2&&value.every(Number.isFinite)&&0<=value[0]&&value[0]<=value[1]&&value[1]<=1,name+' interval');return value;
};
/** Immutable CPU world-data candidate. Rectangles are half-open integer TEXEL
 * ranges, including every bilinear neighbor; caller must certify geographic
 * coverage and weight ranges. Requires independently shader-validated packets;
 * only base/single-fine v1 parents are modeled, not dual-fine v2 parents.
 * Bounds cover reference algebra, NOT WGSL intermediate-rounding error. This
 * is not a ray-domain certificate or GPU path.
 */
export function buildPlanetHeightEnvelopes(packet){
  require(packet instanceof Float32Array&&packet.length>=16,'Float32 packet');
  const version=packet[0],width=packet[2],height=packet[3];
  require([1,3,4].includes(version)&&packet[1]===1&&packet.every(Number.isFinite),'enabled supported finite version (dual-fine v2 unsupported)');
  require(Number.isSafeInteger(width)&&width>=2&&width<=4320&&Number.isSafeInteger(height)&&height>=2&&height<=2160,'parent dimensions');
  const grids={},frames={};
  function grid(name,offset,w,h,periodicX=false){
    require(Number.isSafeInteger(offset)&&offset>=16&&Number.isSafeInteger(w)&&Number.isSafeInteger(h)&&w>=2&&h>=2&&offset+w*h<=packet.length,name+' range');
    grids[name]=buildHeightEnvelope({data:packet.subarray(offset,offset+w*h),width:w,height:h,periodicX});
  }
  grid('parent',16,width,height,true);
  const poles=[packet[7],packet[8]];require(poles.every(Number.isFinite),'pole heights');
  let parentEnd=16+width*height;
  if(packet[9]!==0){
    require(packet[9]===parentEnd&&packet[10]===602&&Number.isInteger(packet[11])&&packet[11]>=0&&packet[11]<72
      &&Number.isInteger(packet[12])&&packet[12]>=1&&packet[12]<=33&&packet[13]===.5&&packet[14]===10800,'single-fine parent ABI');
    grid('fine',packet[9],602,602);parentEnd+=602*602;
  }
  function point(name,d){
    require(Number.isSafeInteger(d)&&d>=16+width*height&&d+40<=packet.length,name+' descriptor');
    require(packet[d]===1&&packet[d+1]===0,name+' single-fine v1 parent required');
    const frame=Array.from(packet.subarray(d+4,d+36));require(frame.every(Number.isFinite),name+' finite frame');
    require(frame[28]===1&&frame[29]===3855&&frame[18]>0&&frame[19]<0,'point CRS/grid');
    const w=frame[7],h=frame[11];require(w<=1025&&h<=1025&&w>=3&&h>=3&&packet[d+2]===d+40,name+' point ABI');
    grid(name,d+40,w,h);frames[name]=Object.freeze(frame);return d+40+w*h;
  }
  let actorDescriptor;
  let end=parentEnd;
  if(version>=3){actorDescriptor=packet[15];require(actorDescriptor===parentEnd,'actor descriptor order');end=point('actor',actorDescriptor);}
  else require(packet[15]===0,'base parent reserved pointer');
  if(version===4){require(packet[actorDescriptor+37]===end,'camera descriptor order');end=point('camera',end);}
  require(packet.length===end,'complete packet length');
  const components=Object.freeze(Object.fromEntries(Object.entries(grids).map(([k,g])=>[k,Object.freeze({width:g.width,height:g.height,global:g.global})])));
  const zero=Object.freeze({min:0,max:0});
  return Object.freeze({version,components,frames:Object.freeze(frames),gpuCertified:false,
    arithmeticModel:'F64 multilinear reference; no WGSL rounding or ray coverage certificate',
    getGrid(name){
      require(Object.hasOwn(grids,name),'known grid required');return grids[name];
    },
    query({parentRect,fineRect,actorRect,cameraRect,
      fineWeight=grids.fine?[0,1]:[0,0],actorWeight=grids.actor?[0,1]:[0,0],
      cameraWeight=grids.camera?[0,1]:[0,0],actorMask=[0,1]}={}){
      weight(fineWeight,'fine weight');weight(actorWeight,'actor weight');weight(cameraWeight,'camera weight');weight(actorMask,'actor mask');
      let nodesVisited=0;
      function query(name,rect,active){
        if(!active)return zero;
        require(grids[name]&&rect,name+' grid and certified rectangle required');
        const r=grids[name].query(rect);nodesVisited+=r.nodesVisited;
        if(name!=='parent')return r;
        return outwardFloat32Interval(Math.min(r.min,...(rect.y0<0?[poles[0]]:[]),...(rect.y1>height?[poles[1]]:[])),
          Math.max(r.max,...(rect.y0<0?[poles[0]]:[]),...(rect.y1>height?[poles[1]]:[])));
      }
      const parent=query('parent',parentRect,true),fine=query('fine',fineRect,fineWeight[1]>0);
      const base=composeHeightEnvelope(parent,fine,zero,{actorWeight:fineWeight,cameraFactor:[0,0]});
      const actor=query('actor',actorRect,actorWeight[1]>0),camera=query('camera',cameraRect,cameraWeight[1]*actorMask[1]>0);
      const cameraFactor=[cameraWeight[0]*actorMask[0],cameraWeight[1]*actorMask[1]];
      const result=composeHeightEnvelope(base,actor,camera,{actorWeight,cameraFactor});
      return Object.freeze({...result,nodesVisited});
    },
  });
}
