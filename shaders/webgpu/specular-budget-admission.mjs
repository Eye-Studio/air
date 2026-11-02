import {createSpecularReconstructionWGSL,packSpecularReconstructionParams} from './specular-reconstruction.mjs';
import {createSpecularSignalExport} from './specular-signal-export.mjs';

/** Explicit approximate budget, not a geometric visibility certificate. All
 * guides are current-frame. The full-rate mode remains the quality reference. */
export function packSpecularBudgetParams({size,nonce,minimumRoughness=.03,normalCosine=.999,
  relativeDepth=.02,absoluteDepth=.05}={}){
  return packSpecularReconstructionParams({origin:[0,0],size,nonce,minimumRoughness,normalCosine,relativeDepth,absoluteDepth});
}
const params=`struct BudgetParams { view:vec4u, thresholds:vec4f, material:vec4f, epoch:vec4u, }
@group(0) @binding(0) var<uniform> p:BudgetParams;
fn finite4(v:vec4f)->bool{return all(abs(v)<vec4f(1e20));}
`;

export function createSpecularBudgetAdmission(){
  const classify=params+`
@group(0) @binding(1) var hit:texture_2d<f32>;
@group(0) @binding(2) var color:texture_2d<f32>;
@group(0) @binding(3) var material:texture_2d<f32>;
@group(0) @binding(4) var eligibility:texture_storage_2d<r32uint,write>;
@compute @workgroup_size(8,8)
fn classifyBudget(@builtin(global_invocation_id) gid:vec3u){
  if(any(gid.xy>=p.view.zw)||any(gid.xy>=textureDimensions(eligibility))){return;}
  let q=vec2i(gid.xy);textureStore(eligibility,q,vec4u(1));
  if(p.epoch.x==0u||any(p.epoch.yzw!=vec3u(0u))||any(p.view.xy!=vec2u(0u))){return;}
  if(any(gid.xy>=textureDimensions(hit))||any(gid.xy>=textureDimensions(color))
    ||any(gid.xy>=textureDimensions(material))){return;}
  let h=textureLoad(hit,q,0);let c=textureLoad(color,q,0);let m=textureLoad(material,q,0);
  let n2=dot(h.xyz,h.xyz);
  if(!finite4(h)||!finite4(c)||!finite4(m)||h.w<=0||n2<.25||n2>4||c.w<.01
    ||m.z!=0||m.w<0||m.w!=floor(m.w)||m.x<p.thresholds.y||m.y>.001){return;}
  textureStore(eligibility,q,vec4u(0));
}`;
  const admit=params+`
@group(0) @binding(1) var radiance:texture_2d<f32>;
@group(0) @binding(2) var completion:texture_2d<u32>;
@group(0) @binding(3) var secondary:texture_2d<f32>;
@group(0) @binding(4) var identity:texture_2d<f32>;
@group(0) @binding(5) var admission:texture_storage_2d<r32uint,write>;
@compute @workgroup_size(8,8)
fn admitBudget(@builtin(global_invocation_id) gid:vec3u){
  let q=gid.xy;if(any(q>=textureDimensions(admission))){return;}
  textureStore(admission,vec2i(q),vec4u(0));
  if(p.epoch.x==0u||any(p.epoch.yzw!=vec3u(0u))||any(p.view.xy!=vec2u(0u))){return;}
  if(any((q+vec2u(1))*2u>=p.view.zw)){return;}
  var firstColor=vec4f(0);var firstHit=vec4f(0);var firstID=vec4f(0);
  for(var y=0u;y<2u;y++){for(var x=0u;x<2u;x++){
    let s=q+vec2u(x,y);
    if(any(s>=textureDimensions(radiance))||any(s>=textureDimensions(completion))
      ||any(s>=textureDimensions(secondary))||any(s>=textureDimensions(identity))){return;}
    if(textureLoad(completion,vec2i(s),0).x!=p.epoch.x){return;}
    let c=textureLoad(radiance,vec2i(s),0);let h=textureLoad(secondary,vec2i(s),0);let id=textureLoad(identity,vec2i(s),0);
    if(!finite4(c)||c.a!=1||!finite4(h)||!finite4(id)){return;}
    // Unknown, character, water and ring secondary classes always keep full rays.
    if((id.y!=0&&id.y!=1&&id.y!=5)||id.w>.001){return;}
    if(id.y==0&&h.w>=0){return;}
    if(id.y!=0&&(h.w<=0||dot(h.xyz,h.xyz)<.25||dot(h.xyz,h.xyz)>4)){return;}
    if(x==0u&&y==0u){firstColor=c;firstHit=h;firstID=id;continue;}
    if(id.y!=firstID.y||id.x!=firstID.x||abs(id.z-firstID.z)>.01){return;}
    let colorLimit=.005+.02*max(max(abs(c.r),max(abs(c.g),abs(c.b))),max(abs(firstColor.r),max(abs(firstColor.g),abs(firstColor.b))));
    if(any(abs(c.rgb-firstColor.rgb)>vec3f(colorLimit))){return;}
    if(id.y!=0){
      if(dot(normalize(h.xyz),normalize(firstHit.xyz))<.999
        ||abs(h.w-firstHit.w)>max(.05,.05*abs(firstHit.w))){return;}
    }
  }}
  textureStore(admission,vec2i(q),vec4u(p.epoch.x,0,0,0));
}`;
  const original=createSpecularReconstructionWGSL();
  const marker='  // No reflected contribution on a primary miss or below canonical reflectivity.';
  if(original.split(marker).length!==2)throw Error('Reconstruction guide boundary changed');
  const reconstruct=original.replace(marker,`  // Unknown primary classes must never turn a raw packet into false zero reuse.
  if(mat.z != 0.0 || mat.w < 0.0 || mat.w != floor(mat.w) || mat.x < recon.thresholds.y || mat.y > 0.001) { return; }
${marker}`);
  const copy=`@group(0) @binding(0) var source:texture_2d<f32>;
@group(0) @binding(1) var referenceOut:texture_storage_2d<rgba16float,write>;
@compute @workgroup_size(8,8) fn copyField(@builtin(global_invocation_id) gid:vec3u){
if(any(gid.xy>=textureDimensions(referenceOut))||any(gid.xy>=textureDimensions(source))){return;}
textureStore(referenceOut,vec2i(gid.xy),textureLoad(source,vec2i(gid.xy),0));}`;
  return Object.freeze({classify,admit,reconstruct,copy});
}

export function createSpecularBudgetExport(manifest){
  const base=createSpecularSignalExport(manifest);
  const member=(layout,name,type='f32',size=4)=>{const m=manifest.layouts[layout]?.members.find(m=>m.name===name);
    if(!m||m.type!==type||m.size!==size||!Number.isSafeInteger(m.offset)||m.offset<0||m.offset%4)throw Error('Secondary record ABI changed');return m.offset;};
  const leaf=member('SpecularCompactPixel','leaf','SpecularContinuationLeaf',176),hit=leaf+member('SpecularContinuationLeaf','hit','Hit',96);
  const word=o=>`bitcast<f32>(records[offset+${o/4}u])`;
  const vector=o=>`vec3f(${[0,4,8].map(n=>word(o+n)).join(',')})`;
  const h=name=>{const offset=hit+member('Hit',name);if(offset+4>384)throw Error('Secondary field outside record');return word(offset);};
  const normal=hit+member('Hit','normal','vec3f',12);if(normal+12>384)throw Error('Secondary normal outside record');
  const prefix=base.code.slice(0,base.code.indexOf('@compute')).replace('var guide:','var secondaryHit:');
  return Object.freeze({abi:base.abi,code:prefix+`
@group(0) @binding(5) var secondaryMaterial:texture_storage_2d<rgba32float,write>;
@group(0) @binding(6) var eligibility:texture_2d<u32>;
@compute @workgroup_size(8,8)
fn exportSpecularSignal(@builtin(global_invocation_id) gid:vec3u){
  if(params.view.z==0u||params.view.w!=0u||any(params.view.xy==vec2u(0u))
    ||any(params.view.xy>vec2u(65535u))||any(params.tile>vec4u(65535u))
    ||any(params.tile.xy+params.tile.zw>params.view.xy)||any(gid.xy>=params.tile.zw)){return;}
  let local=gid.xy+params.tile.xy;if(any(local%2u!=vec2u(0u))){return;}
  let q=local/2u;
  if(any(q>=textureDimensions(signal))||any(q>=textureDimensions(completion))
    ||any(q>=textureDimensions(secondaryHit))||any(q>=textureDimensions(secondaryMaterial))){return;}
  let pixel=vec2i(q);textureStore(signal,pixel,vec4f(0,0,0,-1));textureStore(completion,pixel,vec4u(0));
  textureStore(secondaryHit,pixel,vec4f(0,0,0,-1));textureStore(secondaryMaterial,pixel,vec4f(-1));
  if(any(local>=textureDimensions(eligibility))||textureLoad(eligibility,vec2i(local),0).x!=0u){return;}
  let record=gid.y*params.tile.z+gid.x;if(record>=arrayLength(&records)/96u){return;}
  let offset=record*96u;
  if(!(${word(base.abi.specularOffset)}>.5)||!(${word(base.abi.applyOffset)}>.5)){return;}
  let color=vec4f(${vector(base.abi.colorOffset)},1);
  let hit=vec4f(${vector(normal)},${h('t')});
  var kind=6.0;
  if(hit.w<0){kind=0;}else if(${h('isGravityBody')}>.5){kind=1;}
  else if(${h('isCharacter')}>.5){kind=2;}else if(${h('isRing')}>.5){kind=3;}
  else if(${h('isWater')}>.5){kind=4;}else if(${h('sphereId')}>=0){kind=5;}
  let id=vec4f(${h('sphereId')},kind,${h('roughness')},${h('emission')});
  if(!all(abs(color)<vec4f(1e20))||!all(abs(hit)<vec4f(1e20))||!all(abs(id)<vec4f(1e20))){return;}
  textureStore(signal,pixel,color);textureStore(secondaryHit,pixel,hit);textureStore(secondaryMaterial,pixel,id);
  textureStore(completion,pixel,vec4u(params.view.z,0,0,0));
}`});
}
