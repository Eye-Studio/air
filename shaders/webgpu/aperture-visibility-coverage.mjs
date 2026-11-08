/** Aggregate actual full-scene aperture visibility classifications only.
 * Not a color estimator, compositing/order solution, or runtime activation.
 * Host supplies matching view-local formats/extents, distinct previous/output
 * textures and immutable packets, with one dispatch per actual lens sample. */
export function createApertureVisibilityCoverageWGSL() {
  return `
@group(0) @binding(0) var<uniform> coverageFrame:vec4u;
@group(0) @binding(1) var coverageMaterial:texture_2d<f32>;
@group(0) @binding(2) var coverageDepth:texture_2d<f32>;
@group(0) @binding(3) var coveragePrevious:texture_2d<f32>;
@group(0) @binding(4) var coverageOutput:texture_storage_2d<rgba32float,write>;
fn coverageFinite(v:f32)->bool {
  return (bitcast<u32>(v)&0x7f800000u)!=0x7f800000u;
}
fn coveragePreviousValid(v:vec4f,expected:u32)->bool {
  return coverageFinite(v.x)&&coverageFinite(v.y)&&coverageFinite(v.z)&&coverageFinite(v.w)&&
    v.x>=0.0&&v.y>=0.0&&v.z>=0.0&&v.w>=0.0&&
    floor(v.x)==v.x&&floor(v.y)==v.y&&floor(v.z)==v.z&&floor(v.w)==v.w&&
    v.w<f32(expected)&&v.x+v.y+v.z==v.w;
}
fn coverageContribution(flags:f32,depth:f32)->vec4f {
  if(!coverageFinite(flags)||flags<0.0||flags>65504.0||!coverageFinite(depth)||!(depth>0.0)){
    return vec4f(0.0,0.0,1.0,1.0);
  }
  if((u32(flags+0.01)&2u)!=0u){return vec4f(1.0,0.0,0.0,1.0);}
  return vec4f(0.0,1.0,0.0,1.0);
}
@compute @workgroup_size(8,8)
fn apertureVisibilityCoverageMain(@builtin(global_invocation_id) gid:vec3u){
  let size=coverageFrame.xy;
  if(gid.z!=0u||any(gid.xy>=size)||any(gid.xy>=textureDimensions(coverageOutput))){return;}
  let pixel=vec2i(gid.xy);
  if(any(size==vec2u(0u))||any(textureDimensions(coverageOutput)!=size)||
    any(textureDimensions(coverageMaterial)!=size)||any(textureDimensions(coverageDepth)!=size)||
    coverageFrame.z>1u||coverageFrame.w<1u||coverageFrame.w>4096u){
    textureStore(coverageOutput,pixel,vec4f(-1.0));return;
  }
  var counts=vec4f(0.0);
  if(coverageFrame.z==0u){
    if(any(textureDimensions(coveragePrevious)!=size)){
      textureStore(coverageOutput,pixel,vec4f(-1.0));return;
    }
    counts=textureLoad(coveragePrevious,pixel,0);
    if(!coveragePreviousValid(counts,coverageFrame.w)){
      textureStore(coverageOutput,pixel,vec4f(-1.0));return;
    }
  }
  let flags=textureLoad(coverageMaterial,pixel,0).b;
  let depth=textureLoad(coverageDepth,pixel,0).w;
  textureStore(coverageOutput,pixel,counts+coverageContribution(flags,depth));
}
`;
}
