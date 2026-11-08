/** Reuse the existing bounded separable dilation. Transport rectangles already
 * include physical aperture support, so OR their coarse tile union only AFTER
 * dilation, avoiding a second expansion or per-pixel rectangle-list traversal. */
export function createOpticalReactiveSupport({ h } = {}) {
  const factory = h?.ray?.createRayDofReactiveDilateWGSL;
  if (typeof factory !== 'function') throw TypeError('Shared reactive dilation factory required');
  const horizontal = factory('horizontal');
  let vertical = factory('vertical');
  const store = '  textureStore(maskOut, vec2i(pixel), vec4f(f32(value), 0.0, 0.0, 0.0));';
  if (vertical.split(store).length !== 2 || /opticalTransportTiles/.test(vertical)) throw Error('Shared reactive dilation boundary drift');
  vertical = '@group(0) @binding(3) var<storage,read> opticalTransportTiles:array<u32>;\n' + vertical.replace(store, `
  let opticalTileSize=(size+7u)/8u;
  let opticalWords=opticalTileSize.x*opticalTileSize.y;
  if(frame.params.w!=opticalWords||arrayLength(&opticalTransportTiles)<opticalWords){value=1u;}
  else {value|=select(0u,1u,opticalTransportTiles[(pixel.y/8u)*opticalTileSize.x+pixel.x/8u]!=0u);}
` + store);
  const seed = `
struct Frame { inputRect:vec4u, params:vec4u, }
@group(0) @binding(0) var<uniform> frame:Frame;
@group(0) @binding(1) var guideIn:texture_2d<f32>;
@group(0) @binding(2) var materialIn:texture_2d<f32>;
@group(0) @binding(3) var motionIn:texture_2d<f32>;
@group(0) @binding(4) var normalIn:texture_2d<f32>;
@group(0) @binding(5) var previousGuide:texture_2d<f32>;
@group(0) @binding(6) var previousNormal:texture_2d<f32>;
@group(0) @binding(7) var maskOut:texture_storage_2d<rgba8unorm,write>;
fn opticalFinite(v:vec4f)->bool{return all(abs(v)<=vec4f(1e30));}
@compute @workgroup_size(8,8)
fn opticalReactiveSeedMain(@builtin(global_invocation_id) id:vec3u) {
  let size=textureDimensions(maskOut);
  if(id.z!=0u||any(id.xy>=size)){return;}
  let p=vec2i(id.xy); let flags=frame.params.z;
  var reactive=(flags&1u)!=0u||(flags&~31u)!=0u||(flags&16u)==0u||any(frame.inputRect.xy!=vec2u(0u))||
    any(frame.inputRect.zw!=size)||any(textureDimensions(guideIn)!=size)||
    any(textureDimensions(materialIn)!=size)||any(textureDimensions(motionIn)!=size)||any(textureDimensions(normalIn)!=size)||
    any(textureDimensions(previousGuide)!=size)||any(textureDimensions(previousNormal)!=size);
  if(!reactive) {
    let guide=textureLoad(guideIn,p,0); let material=textureLoad(materialIn,p,0); let motion=textureLoad(motionIn,p,0);
    let normal=textureLoad(normalIn,p,0); let normalLength=dot(normal.xyz,normal.xyz);
    reactive=!opticalFinite(guide)||!opticalFinite(material)||!opticalFinite(motion)||!opticalFinite(normal)||normal.w!=0.0||guide.x<0.0||guide.y<0.0||
      guide.w<0.0||guide.w>=16777216.0||floor(guide.w)!=guide.w||material.a<0.0||
      motion.z!=1.0||motion.w<0.0||motion.w>0.5||
      (guide.x==0.0&&guide.w!=0.0)||(guide.x>0.0&&(guide.w==0.0||normalLength<0.9||normalLength>1.1));
    // Camera screen velocity alone is NOT a transport change; it is reprojected.
    // Rough/specular transport and non-planar shadow receivers use conservative
    // seeds whenever dynamic casters exist. Exact geometry still shades them.
    reactive=reactive||((flags&4u)!=0u&&material.a>0.0)||((flags&2u)!=0u&&(flags&8u)!=0u&&(guide.w==1.0||guide.w>=3.0));
    if(!reactive) {
      let position=vec2f(id.xy)-motion.xy;
      if(any(position<=vec2f(-1.0))||any(position>=vec2f(size))){reactive=true;}
      else {
        let base=vec2i(floor(position)); let f=fract(position);
        for(var y=0;y<2;y++){for(var x=0;x<2;x++){
          let weight=select(1.0-f.x,f.x,x==1)*select(1.0-f.y,f.y,y==1);
          if(weight<=0.0){continue;}
          let q=base+vec2i(x,y);
          if(any(q<vec2i(0))||any(q>=vec2i(size))){reactive=true;continue;}
          let old=textureLoad(previousGuide,q,0); let oldN=textureLoad(previousNormal,q,0);
          if(!opticalFinite(old)||!opticalFinite(oldN)||oldN.w!=0.0||old.w!=guide.w||old.x<0.0||old.y<0.0||
            (old.x==0.0)!=(guide.x==0.0)||abs(old.z-guide.z)>0.5||
            (old.z<0.0&&guide.z>0.0)||(old.z>0.0&&guide.z<0.0)){reactive=true;}
          let oldLength=dot(oldN.xyz,oldN.xyz);
          if(guide.x>0.0&&(guide.y<=0.0||oldLength<0.9||oldLength>1.1||abs(old.x-guide.y)>max(0.01,0.002*guide.y)||dot(normal.xyz,oldN.xyz)<0.95)){reactive=true;}
        }}
      }
    }
  }
  textureStore(maskOut,p,vec4f(select(0.0,1.0,reactive),0.0,0.0,0.0));
}
`;
  return { seed, horizontal, vertical,
    entries: { seed: 'opticalReactiveSeedMain', horizontal: 'dofReactiveHorizontalMain', vertical: 'dofReactiveVerticalMain' },
    scope: 'bounded-optical-transport-reactivity', ordinaryAccepted: false };
}
