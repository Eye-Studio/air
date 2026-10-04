// Both inputs come from the same queue-ordered particle reconstruction.
// Rejection leaves ALL previously accepted geometry and pose untouched.
// Uniform is64B. Mode0 is exact binary v1. Mode1 admits a version2 cap candidate
// from ordered prepare/build/finalize. jointCapVolume is an admission oracle only;
// do not assemble massCap library bindings or invert radius here.
struct JointParams { control:vec4u, metric:vec4f, sequence:vec4u, capMetric:vec4f }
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
const JOINT_F32_MAX:f32=3.4028234663852886e38;
const JOINT_MIN_NORMAL:f32=1.1754943508222875e-38;
const JOINT_PI:f32=3.141592653589793;
fn jointFinite(x:f32)->bool {return abs(x)<=JOINT_F32_MAX;}
fn jointFinite4(v:vec4f)->bool {return all(abs(v)<=vec4f(JOINT_F32_MAX));}
fn jointNormal(x:f32)->bool {return jointFinite(x)&&abs(x)>=JOINT_MIN_NORMAL;}
fn jointCapVolume(radius:f32,height:f32)->f32 {
  if(height>=radius){return(4.0*JOINT_PI/3.0)*radius*radius*radius;}
  let capHeight=radius+height;
  return(JOINT_PI/3.0)*capHeight*capHeight*(2.0*radius-height);
}
fn jointRelOk(achieved:f32,volume:f32)->bool {
  return jointFinite(achieved)&&achieved>0.0&&abs(achieved-volume)/volume<=2.0e-5;
}
fn jointTailZero(n:u32)->bool {
  for(var i=n;i<8192u;i++){
    if(any(jc[2u+i]!=vec4f(0.0))){return false;}
  }
  return true;
}
fn jointCapMetricOk()->bool {
  let m=jp.capMetric;
  if(!jointFinite4(m)||abs(m.x)>4096.0){return false;}
  if(!(m.y>=1.0e-18&&m.y<=0.5)){return false;}
  if(!jointNormal(m.z)||!(m.z>0.0&&m.z<=0.5)){return false;}
  if(!jointNormal(m.w)||!(m.z<m.w&&m.w<=1.0)){return false;}
  if(bitcast<u32>(m.z)!=bitcast<u32>(jp.metric.z)
    ||bitcast<u32>(m.w)!=bitcast<u32>(jp.metric.y)){return false;}
  return jointRelOk(jointCapVolume(m.z,m.z),m.y);
}
fn jointBodyV1(n:u32,isolated:u32)->bool {
  var count=0u;
  for(var i=0u;i<n;i++){
    let p=jc[2u+i];
    if(!jointFinite4(p)||any(abs(p.xyz)>vec3f(4096.0))||(p.w!=0.0&&p.w!=1.0)){return false;}
    if(p.w==1.0){count++;}
  }
  return count==isolated&&jointTailZero(n);
}
fn jointBodyV2(n:u32,isolated:u32)->bool {
  if(!jointCapMetricOk()){return false;}
  let floorY=jp.capMetric.x;
  let volume=jp.capMetric.y;
  if(any(bitcast<vec4u>(jc[1])!=bitcast<vec4u>(jp.capMetric))){return false;}
  var count=0u;
  for(var i=0u;i<n;i++){
    let p=jc[2u+i];
    if(!jointFinite4(p)||any(abs(p.xyz)>vec3f(4096.0))||p.w<0.0){return false;}
    if(p.w==0.0){continue;}
    if(!(p.w>0.0&&p.w<=1.0)||p.y<floorY){return false;}
    if(!jointRelOk(jointCapVolume(p.w,p.y-floorY),volume)){return false;}
    count++;
  }
  return count==isolated&&jointTailZero(n);
}
fn jointValid()->bool {
  let n=jp.control.y;
  if(n>8192u || jp.control.z<1u || jp.control.z>2048u
    ||jp.control.w<1u||jp.control.w>1048576u){return false;}
  if(jp.control.x!=32u+jp.control.z*4u+jp.control.w*4u){return false;}
  if(arrayLength(&jf)<jp.control.x||arrayLength(&acceptedField)<jp.control.x
    ||arrayLength(&jc)<8194u||arrayLength(&acceptedComponents)<8194u
    ||arrayLength(&jfs)<4u||arrayLength(&jcs)<4u||arrayLength(&js)<8u){return false;}
  if(jp.sequence.x==0u||any(jp.sequence.zw!=vec2u(0u))){return false;}
  let mode=jp.sequence.y;
  if(mode>1u){return false;}
  if(!jointFinite4(jp.metric)||any(jp.metric.xyz<=vec3f(0.0))
    ||jp.metric.w<2.0||jp.metric.w>16.0||floor(jp.metric.w)!=jp.metric.w){return false;}
  if(jfs[0]!=0u||jcs[0]!=0u||jf[0]!=3u||jf[3]!=n){return false;}
  let nodesPerTile=(u32(jp.metric.w)+1u)*(u32(jp.metric.w)+1u)*(u32(jp.metric.w)+1u);
  if(jf[1]>jp.control.z||jf[2]>jp.control.w||jf[2]!=jf[1]*nodesPerTile
    ||jfs[1]!=jf[2]||jfs[2]!=jf[1]||jfs[3]!=jf[12]||jf[7]!=jp.control.w||jf[10]!=jp.control.z){return false;}
  if(jf[4]!=bitcast<u32>(jp.metric.x)||jf[5]!=bitcast<u32>(jp.metric.y)
    ||jf[8]!=bitcast<u32>(jp.metric.z)||jf[6]!=u32(jp.metric.w)){return false;}
  let header=bitcast<vec4u>(jc[0]);
  if(header.y!=n||header.z>n||header.w!=0u
    ||jcs[1]!=n||jcs[3]!=header.z){return false;}
  if(mode==0u){
    if(any(bitcast<vec4u>(jp.capMetric)!=vec4u(0u))){return false;}
    if(header.x!=1u||any(jc[1]!=jp.metric)){return false;}
    return jointBodyV1(n,header.z);
  }
  if(header.x!=2u){return false;}
  return jointBodyV2(n,header.z);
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
