import {WATER_TRIANGLE_CLUSTER_SIZE} from '../../engine/water/triangle-visibility-contract.mjs';
import {waterCascadeGeometrySource,withFoldedTriangleValidation} from '../../engine/water/spectral-cascade-geometry.mjs';
import {extractUniqueFunction} from '../../engine/water/wgsl-function-source.mjs';
import {createWaterSurfaceVisibilityQuerySource} from './water-surface-visibility.mjs';

// Node32B uses INVALID=0, EMPTY=0x40000000, INTERNAL=0x80000000.
// Only topology-owned padding can be EMPTY. Invalid geometry poisons ancestors.
const records = /* wgsl */`
struct TriangleVisibilityNode { lo:vec3f, kind:u32, hi:vec3f, first:u32 }
struct TriangleVisibilityInfo {
  triangleCount:u32, vertexCount:u32, leafCapacity:u32, nodeCount:u32,
}
struct TriangleVisibilityLevel { offset:u32, count:u32, childOffset:u32, pad:u32 }
struct TriangleVisibilityVertex { position:vec4f, normalJac:vec4f }
const WATER_TRIANGLE_CLUSTER_SIZE:u32=${WATER_TRIANGLE_CLUSTER_SIZE}u;
fn triangleVisibilityInvalid()->TriangleVisibilityNode {
  return TriangleVisibilityNode(vec3f(0.0),0u,vec3f(0.0),0u);
}
fn triangleVisibilityFinite(value:vec4f)->bool {
  return all(abs(value)<=vec4f(3.402823466e38));
}
`;

export const triangleVisibilityLeavesSource = records +
extractUniqueFunction(waterCascadeGeometrySource, 'waterCascadeTriangleValid') + /* wgsl */`
@group(0) @binding(0) var<storage,read_write> triangleNodes:array<TriangleVisibilityNode>;
@group(0) @binding(1) var<storage,read> triangleVertices:array<TriangleVisibilityVertex>;
@group(0) @binding(2) var<storage,read> triangleIndices:array<u32>;
@group(0) @binding(3) var<uniform> triangleInfo:TriangleVisibilityInfo;
@compute @workgroup_size(64)
fn triangleVisibilityLeaves(@builtin(global_invocation_id) id:vec3u) {
  let leaf=id.x;
  if(leaf>=triangleInfo.leafCapacity||leaf>=arrayLength(&triangleNodes)){return;}
  triangleNodes[leaf]=triangleVisibilityInvalid();
  if(triangleInfo.triangleCount==0u||triangleInfo.triangleCount>1048576u
    ||triangleInfo.leafCapacity>65536u
    ||arrayLength(&triangleNodes)<triangleInfo.nodeCount
    ||arrayLength(&triangleVertices)<triangleInfo.vertexCount
    ||arrayLength(&triangleIndices)/3u<triangleInfo.triangleCount){return;}
  let first=leaf*WATER_TRIANGLE_CLUSTER_SIZE;
  if(first>=triangleInfo.triangleCount){
    triangleNodes[leaf]=TriangleVisibilityNode(vec3f(0.0),0x40000000u,vec3f(0.0),0u);
    return;
  }
  let count=min(WATER_TRIANGLE_CLUSTER_SIZE,triangleInfo.triangleCount-first);
  var lo=vec3f(3.402823466e38);
  var hi=vec3f(-3.402823466e38);
  for(var t=first;t<first+count;t++){
    let a=triangleIndices[t*3u];let b=triangleIndices[t*3u+1u];let c=triangleIndices[t*3u+2u];
    if(a>=triangleInfo.vertexCount||b>=triangleInfo.vertexCount||c>=triangleInfo.vertexCount){return;}
    let va=triangleVertices[a];let vb=triangleVertices[b];let vc=triangleVertices[c];
    if(va.position.w!=1.0||vb.position.w!=1.0||vc.position.w!=1.0
      ||!triangleVisibilityFinite(va.position)||!triangleVisibilityFinite(vb.position)
      ||!triangleVisibilityFinite(vc.position)||!triangleVisibilityFinite(va.normalJac)
      ||!triangleVisibilityFinite(vb.normalJac)||!triangleVisibilityFinite(vc.normalJac)
      ||!waterCascadeTriangleValid(va.position.xyz,vb.position.xyz,vc.position.xyz)){return;}
    lo=min(lo,min(va.position.xyz,min(vb.position.xyz,vc.position.xyz)));
    hi=max(hi,max(va.position.xyz,max(vb.position.xyz,vc.position.xyz)));
  }
  // Conservative boxes only: no expansion of the optical triangle itself.
  let padding=max(vec3f(1e-5),max(abs(lo),abs(hi))*vec3f(8.0*1.1920928955078125e-7));
  lo-=padding;hi+=padding;
  if(!triangleVisibilityFinite(vec4f(lo,0.0))||!triangleVisibilityFinite(vec4f(hi,0.0))){return;}
  triangleNodes[leaf]=TriangleVisibilityNode(lo,count,hi,first);
}
`;

export const triangleVisibilityParentsSource = records + /* wgsl */`
@group(0) @binding(0) var<storage,read_write> triangleNodes:array<TriangleVisibilityNode>;
@group(0) @binding(1) var<uniform> triangleLevel:TriangleVisibilityLevel;
@compute @workgroup_size(64)
fn triangleVisibilityParents(@builtin(global_invocation_id) id:vec3u) {
  let i=id.x;
  if(i>=triangleLevel.count){return;}
  let length=arrayLength(&triangleNodes);
  if(triangleLevel.offset>=length||i>=length-triangleLevel.offset){return;}
  let at=triangleLevel.offset+i;
  triangleNodes[at]=triangleVisibilityInvalid();
  if(triangleLevel.count==0u||triangleLevel.count>16384u
    ||triangleLevel.childOffset>=triangleLevel.offset
    ||i>(0xffffffffu-triangleLevel.childOffset)/4u){return;}
  let first=triangleLevel.childOffset+i*4u;
  if(first>=at||at-first<4u){return;}
  var occupied=false;
  var lo=vec3f(3.402823466e38);var hi=vec3f(-3.402823466e38);
  for(var child=first;child<first+4u;child++){
    let node=triangleNodes[child];
    if(node.kind==0u){return;}
    if(node.kind==0x40000000u){continue;}
    if(node.kind!=0x80000000u&&(node.kind<1u||node.kind>WATER_TRIANGLE_CLUSTER_SIZE)){return;}
    if(!triangleVisibilityFinite(vec4f(node.lo,0.0))
      ||!triangleVisibilityFinite(vec4f(node.hi,0.0))||any(node.lo>node.hi)){return;}
    occupied=true;lo=min(lo,node.lo);hi=max(hi,node.hi);
  }
  if(!occupied){
    triangleNodes[at]=TriangleVisibilityNode(vec3f(0.0),0x40000000u,vec3f(0.0),0u);
    return;
  }
  triangleNodes[at]=TriangleVisibilityNode(lo,0x80000000u,hi,first);
}
`;

/** Shared accepted-tree ABI and canonical topology checks, without ray traversal. */
export function createTriangleVisibilityCommonSource({group=0,binding=0,foldedSurface=false}={}){
  if(!Number.isSafeInteger(group)||group<0||group>0xffffffff
    ||!Number.isSafeInteger(binding)||binding<0||binding>0xfffffffc)
    throw RangeError('triangle visibility bindings');
  return records+withFoldedTriangleValidation(extractUniqueFunction(waterCascadeGeometrySource,'waterCascadeTriangleValid'),foldedSurface)
    +/* wgsl */`
@group(${group}) @binding(${binding}) var<storage,read> triangleNodes:array<TriangleVisibilityNode>;
@group(${group}) @binding(${binding+1}) var<storage,read> triangleVertices:array<TriangleVisibilityVertex>;
@group(${group}) @binding(${binding+2}) var<storage,read> triangleIndices:array<u32>;
@group(${group}) @binding(${binding+3}) var<uniform> triangleInfo:TriangleVisibilityInfo;
fn triangleVisibilityInfoValid()->bool {
  if(triangleInfo.triangleCount==0u||triangleInfo.triangleCount>1048576u
    ||triangleInfo.vertexCount<3u||triangleInfo.vertexCount>arrayLength(&triangleVertices)
    ||arrayLength(&triangleIndices)/3u<triangleInfo.triangleCount){return false;}
  let clusters=(triangleInfo.triangleCount+WATER_TRIANGLE_CLUSTER_SIZE-1u)/WATER_TRIANGLE_CLUSTER_SIZE;
  var capacity=1u;
  for(var i=0u;i<9u;i++){
    if(capacity>=clusters){break;}capacity*=4u;
  }
  if(capacity!=triangleInfo.leafCapacity){return false;}
  var count=capacity;var nodes=0u;
  for(var i=0u;i<10u;i++){
    nodes+=count;if(count==1u){break;}count/=4u;
  }
  return triangleInfo.nodeCount==nodes&&nodes<=arrayLength(&triangleNodes);
}
// x=valid, y=canonical level count, z=first triangle in this subtree.
fn triangleVisibilityNodeShape(at:u32)->vec3u {
  if(at>=triangleInfo.nodeCount){return vec3u(0);}
  let node=triangleNodes[at];
  var levelCount=triangleInfo.leafCapacity;var offset=0u;var childOffset=0u;
  for(var level=0u;level<10u;level++){
    if(at<offset+levelCount){break;}
    childOffset=offset;offset+=levelCount;levelCount/=4u;
  }
  if(levelCount==0u||at<offset||at>=offset+levelCount){return vec3u(0);}
  let firstTriangle=(at-offset)*(triangleInfo.leafCapacity/levelCount)*WATER_TRIANGLE_CLUSTER_SIZE;
  if(firstTriangle>=triangleInfo.triangleCount){
    if(node.kind!=0x40000000u||node.first!=0u||any(node.lo!=vec3f(0.0))
      ||any(node.hi!=vec3f(0.0))){return vec3u(0);}
  }else{
    if(levelCount==triangleInfo.leafCapacity){
      if(node.kind!=min(WATER_TRIANGLE_CLUSTER_SIZE,triangleInfo.triangleCount-firstTriangle)
        ||node.first!=firstTriangle){return vec3u(0);}
    }else if(node.kind!=0x80000000u||node.first!=childOffset+(at-offset)*4u){return vec3u(0);}
    if(!triangleVisibilityFinite(vec4f(node.lo,0.0))
      ||!triangleVisibilityFinite(vec4f(node.hi,0.0))||any(node.lo>node.hi)){return vec3u(0);}
  }
  return vec3u(1u,levelCount,firstTriangle);
}
`;
}

/** Indexed occlusion: 0=unknown, 1=clear open interval, 2=hit.
 * No launch-triangle skipping; buffers remain immutable under the producer lease.
 */
export function createTriangleVisibilityQuerySource(options={}){
  const prior=createWaterSurfaceVisibilityQuerySource({includeMesh:false});
  return createTriangleVisibilityCommonSource(options)
    +extractUniqueFunction(prior,'waterVisibilityBox')
    +extractUniqueFunction(prior,'waterVisibilityTriangle')+/* wgsl */`
fn triangleVisibilityOcclusion(origin:vec3f,direction:vec3f,tMin:f32,tMax:f32,
  maxVisits:u32,maxTriangles:u32)->u32 {
  if(!all(abs(origin)<=vec3f(1e6))||!all(abs(direction)<=vec3f(1.0))
    ||abs(dot(direction,direction)-1.0)>1e-4||!(tMin>=0.0)||!(tMax>tMin)||tMax>1e6
    ||maxVisits==0u||maxVisits>4096u||maxTriangles==0u||maxTriangles>65536u
    ||!triangleVisibilityInfoValid()){return 0u;}
  var stack:array<u32,32>;stack[0]=triangleInfo.nodeCount-1u;
  var pending=1u;var tested=0u;
  for(var visit=0u;visit<maxVisits;visit++){
    if(pending==0u){return 1u;}
    pending-=1u;let at=stack[pending];
    let shape=triangleVisibilityNodeShape(at);if(shape.x==0u){return 0u;}
    if(shape.z>=triangleInfo.triangleCount){continue;}
    let node=triangleNodes[at];
    if(!waterVisibilityBox(origin,direction,node.lo,node.hi,tMin,tMax)){continue;}
    if(shape.y==triangleInfo.leafCapacity){
      for(var triangle=node.first;triangle<node.first+node.kind;triangle++){
        if(tested>=maxTriangles){return 0u;}tested+=1u;
        let a=triangleIndices[triangle*3u];let b=triangleIndices[triangle*3u+1u];
        let c=triangleIndices[triangle*3u+2u];
        if(a>=triangleInfo.vertexCount||b>=triangleInfo.vertexCount||c>=triangleInfo.vertexCount){return 0u;}
        let va=triangleVertices[a];let vb=triangleVertices[b];let vc=triangleVertices[c];
        if(va.position.w!=1.0||vb.position.w!=1.0||vc.position.w!=1.0
          ||!triangleVisibilityFinite(va.position)||!triangleVisibilityFinite(vb.position)
          ||!triangleVisibilityFinite(vc.position)||!triangleVisibilityFinite(va.normalJac)
          ||!triangleVisibilityFinite(vb.normalJac)||!triangleVisibilityFinite(vc.normalJac)
          ||!waterCascadeTriangleValid(va.position.xyz,vb.position.xyz,vc.position.xyz)){return 0u;}
        let hit=waterVisibilityTriangle(origin,direction,va.position.xyz,vb.position.xyz,vc.position.xyz,tMin,tMax);
        if(hit!=1u){return hit;}
      }
    }else{
      if(pending+4u>32u||node.first>=at||at-node.first<4u){return 0u;}
      for(var child=0u;child<4u;child++){stack[pending+child]=node.first+child;}
      pending+=4u;
    }
  }
  return select(0u,1u,pending==0u);
}
`;
}
