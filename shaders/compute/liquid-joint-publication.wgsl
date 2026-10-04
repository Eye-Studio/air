// Both inputs come from the same queue-ordered particle reconstruction.
// Rejection leaves ALL previously accepted geometry and pose untouched.
struct JointParams { control:vec4u, metric:vec4f, sequence:vec4u }
@group(0) @binding(0) var<uniform> jp:JointParams;
@group(0) @binding(1) var<storage,read> jf:array<u32>;
@group(0) @binding(2) var<storage,read> jc:array<vec4f>;
@group(0) @binding(3) var<storage,read> jfs:array<u32>;
@group(0) @binding(4) var<storage,read> jcs:array<u32>;
@group(0) @binding(5) var<storage,read_write> acceptedField:array<u32>;
@group(0) @binding(6) var<storage,read_write> acceptedComponents:array<vec4f>;
// Accepted producer certificate0..3, last error4, accepted sequence5/count6,
// per-request admission7. A failed request never destroys the old certificate.
@group(0) @binding(7) var<storage,read_write> js:array<u32>;
fn jointFinite4(v:vec4f)->bool {return all(abs(v)<=vec4f(3.4028234663852886e38));}
fn jointValid()->bool {
  let n=jp.control.y;
  if(n>8192u || jp.control.z<1u || jp.control.z>2048u
    ||jp.control.w<1u||jp.control.w>1048576u){return false;}
  if(jp.control.x!=32u+jp.control.z*4u+jp.control.w*4u){return false;}
  if(arrayLength(&jf)<jp.control.x||arrayLength(&acceptedField)<jp.control.x
    ||arrayLength(&jc)<8194u||arrayLength(&acceptedComponents)<8194u
    ||arrayLength(&jfs)<4u||arrayLength(&jcs)<4u||arrayLength(&js)<8u){return false;}
  if(any(jp.sequence.yzw!=vec3u(0u))||jp.sequence.x==0u){return false;}
  if(!jointFinite4(jp.metric)||any(jp.metric.xyz<=vec3f(0.0))
    ||jp.metric.w<2.0||jp.metric.w>16.0||floor(jp.metric.w)!=jp.metric.w){return false;}
  if(jfs[0]!=0u||jcs[0]!=0u||jf[0]!=3u||jf[3]!=n){return false;}
  let nodesPerTile=(u32(jp.metric.w)+1u)*(u32(jp.metric.w)+1u)*(u32(jp.metric.w)+1u);
  if(jf[1]>jp.control.z||jf[2]>jp.control.w||jf[2]!=jf[1]*nodesPerTile
    ||jfs[1]!=jf[2]||jfs[2]!=jf[1]||jfs[3]!=jf[12]||jf[7]!=jp.control.w||jf[10]!=jp.control.z){return false;}
  if(jf[4]!=bitcast<u32>(jp.metric.x)||jf[5]!=bitcast<u32>(jp.metric.y)
    ||jf[8]!=bitcast<u32>(jp.metric.z)||jf[6]!=u32(jp.metric.w)){return false;}
  let header=bitcast<vec4u>(jc[0]);
  if(header.x!=1u||header.y!=n||header.z>n||header.w!=0u
    ||any(jc[1]!=jp.metric)||jcs[1]!=n||jcs[3]!=header.z){return false;}
  var isolated=0u;
  for(var i=0u;i<n;i++){
    let p=jc[2u+i];
    if(!jointFinite4(p)||any(abs(p.xyz)>vec3f(4096.0))||(p.w!=0.0&&p.w!=1.0)){return false;}
    if(p.w==1.0){isolated++;}
  }
  return isolated==header.z;
}
@compute @workgroup_size(1)
fn validateJointLiquidPublication(){
  if(arrayLength(&js)<8u){return;}
  let valid=jointValid();
  js[4]=select(1u,0u,valid);js[7]=select(0u,1u,valid);
}
@compute @workgroup_size(64)
fn publishJointLiquidPublication(@builtin(global_invocation_id) gid:vec3u){
  if(arrayLength(&js)<8u||js[7]!=1u){return;}
  let i=gid.x;
  for(var lane=0u;lane<4u;lane++){
    let word=i*4u+lane;
    if(word<jp.control.x){acceptedField[word]=jf[word];}
  }
  if(i<8194u){acceptedComponents[i]=jc[i];}
  if(i==0u){
    for(var k=0u;k<4u;k++){js[k]=jfs[k];}
    js[5]=jp.sequence.x;js[6]=bitcast<vec4u>(jc[0]).z;
  }
}
