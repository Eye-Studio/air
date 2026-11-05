// Shared WGSL for browser/native. One rejection bit covers all active views.
export const WATER_FRAME_ADMISSION_WGSL = Object.freeze({
  diagnose: `
@group(0) @binding(0) var status: texture_2d<u32>;
@group(0) @binding(1) var<storage,read_write> counts: array<atomic<u32>,8>;
@group(0) @binding(2) var<uniform> rect: vec4u;
var<workgroup> bins: array<atomic<u32>,8>;
@compute @workgroup_size(8,8)
fn diagnoseMain(@builtin(global_invocation_id) id: vec3u,
                @builtin(local_invocation_index) lane: u32) {
  if(lane<8u) {atomicStore(&bins[lane],0u);}
  workgroupBarrier();
  if(all(id.xy<rect.zw)) {
    let pixel=rect.xy+id.xy;
    if(any(pixel>=textureDimensions(status))) {atomicAdd(&bins[7],1u);}
    else {
      let value=textureLoad(status,vec2i(pixel),0).x;
      atomicAdd(&bins[min(value,6u)],1u);
    }
  }
  workgroupBarrier();
  if(lane<8u) {atomicAdd(&counts[lane],atomicLoad(&bins[lane]));}
}`,
  preparePost: `
struct Admission {rejected:u32,previousRejected:u32}
@group(0) @binding(0) var<storage,read> admission: Admission;
@group(0) @binding(1) var<storage,read_write> postWords: array<vec4f>;
@compute @workgroup_size(1)
fn preparePostMain() {
  // PostUniforms ABI words8/9: frameAlpha/resetAccum. Camera CPU state
  // advanced after a rejected frame; do not blend its stale accepted history.
  if(admission.previousRejected!=0u) {postWords[2].x=1.0;postWords[2].y=1.0;}
}`,
  reduce: `
@group(0) @binding(0) var status: texture_2d<u32>;
@group(0) @binding(1) var<storage,read_write> rejected: atomic<u32>;
@group(0) @binding(2) var<uniform> rect: vec4u;
var<workgroup> bad: array<u32,64>;
@compute @workgroup_size(8,8)
fn reduceMain(@builtin(global_invocation_id) id: vec3u,
              @builtin(local_invocation_index) lane: u32) {
  var invalid=0u;
  if(all(id.xy<rect.zw)) {
    let pixel=rect.xy+id.xy;
    if(any(pixel>=textureDimensions(status))) {invalid=1u;}
    else {
      let value=textureLoad(status,vec2i(pixel),0).x;
      invalid=select(1u,0u,value>=1u&&value<=3u);
    }
  }
  bad[lane]=invalid;
  workgroupBarrier();
  for(var stride=32u;stride>0u;stride=stride/2u) {
    if(lane<stride) {bad[lane]=bad[lane]|bad[lane+stride];}
    workgroupBarrier();
  }
  if(lane==0u&&bad[0]!=0u) {atomicOr(&rejected,1u);}
}`,
  compose: `
struct Admission {rejected:u32,previousRejected:u32,generatedBits:u32,reserved:u32}
@group(0) @binding(0) var<storage,read_write> admission: Admission;
@group(0) @binding(1) var candidate: texture_2d<f32>;
@group(0) @binding(2) var previous: texture_2d<f32>;
@group(0) @binding(3) var accumulated: texture_2d<f32>;
@group(0) @binding(4) var output: texture_storage_2d<rgba16float,write>;
@group(0) @binding(5) var history: texture_storage_2d<rgba16float,write>;
@compute @workgroup_size(8,8)
fn composeMain(@builtin(global_invocation_id) id: vec3u) {
  let dims=textureDimensions(output);
  if(any(id.xy>=dims)||id.z!=0u) {return;}
  let p=vec2i(id.xy);
  // Branch before loading candidate: rejected NaN/unwritten data never enters
  // presentation or either accepted history texture.
  if(admission.rejected!=0u) {
    textureStore(output,p,textureLoad(previous,p,0));
    textureStore(history,p,textureLoad(accumulated,p,0));
  } else {
    let color=textureLoad(candidate,p,0);
    textureStore(output,p,color);textureStore(history,p,color);
  }
  // Generated presentation does not repair real-frame correspondence.
  if(all(id.xy==vec2u(0u))) {
    if(admission.rejected!=0u) {admission.previousRejected=1u;}
    else if(admission.generatedBits==0u) {admission.previousRejected=0u;}
  }
}`,
});
