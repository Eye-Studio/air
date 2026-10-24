import {waterSurfaceMeshSource,waterSurfacePositionSource} from '../../engine/water/surface-mesh.mjs';

export const waterVisibilityNodeSource=/* wgsl */`
struct WaterVisibilityNode { lo:vec3f, valid:u32, hi:vec3f, child:u32 }
struct WaterVisibilityLevel { offset:u32, childOffset:u32, side:u32, childSide:u32 }
fn waterVisibilityEmpty()->WaterVisibilityNode {
  return WaterVisibilityNode(vec3f(0.0),0u,vec3f(0.0),0u);
}
fn waterSurfaceGridCoordinate(vertexIndex:u32)->vec2f {
  let row=waterSurfaceMesh.resolution+1u;
  return vec2f(vec2u(vertexIndex%row,vertexIndex/row));
}
fn waterSurfaceLaunchTriangle(grid:vec2f)->vec2u {
  let r=waterSurfaceMesh.resolution;
  if(!all(grid>=vec2f(0.0))||!all(grid<vec2f(f32(r)))){return vec2u(0);}
  let cell=vec2u(floor(grid));let local=grid-vec2f(cell);
  let uncertainty=8.0*1.1920928955078125e-7*max(1.0,max(abs(grid.x),abs(grid.y)));
  if(any(local<=vec2f(uncertainty))||any(local>=vec2f(1.0-uncertainty))
    ||abs(local.x+local.y-1.0)<=uncertainty){return vec2u(0);}
  return vec2u(2u*(cell.y*r+cell.x)+select(0u,1u,local.x+local.y>1.0),1u);
}
`;

/** Bottom-up quadtree of the exact current indexed mesh, not a height-only proxy. */
export const waterSurfaceVisibilityBuildSource=waterSurfaceMeshSource+waterVisibilityNodeSource+/* wgsl */`
@group(1) @binding(0) var<storage,read_write> visibilityNodes:array<WaterVisibilityNode>;
@group(1) @binding(1) var<uniform> visibilityLevel:WaterVisibilityLevel;
@compute @workgroup_size(64) fn waterVisibilityLeaves(@builtin(global_invocation_id) id:vec3u){
  let side=visibilityLevel.side;let i=id.x;
  if(i>=side*side){return;}
  let at=visibilityLevel.offset+i;
  if(at>=arrayLength(&visibilityNodes)){return;}
  visibilityNodes[at]=waterVisibilityEmpty();
  if(side!=waterSurfaceMesh.resolution){return;}
  let first=(i/side)*(side+1u)+i%side;
  let a=waterSurfaceVertex(first);let b=waterSurfaceVertex(first+1u);
  let c=waterSurfaceVertex(first+side+1u);let d=waterSurfaceVertex(first+side+2u);
  if(a.valid==0u||b.valid==0u||c.valid==0u||d.valid==0u){return;}
  let lo=min(min(a.position,b.position),min(c.position,d.position));
  let hi=max(max(a.position,b.position),max(c.position,d.position));
  // Pad boxes only; triangle acceptance below is not inflated.
  let pad=max(vec3f(1e-5),max(abs(lo),abs(hi))*vec3f(8.0*1.1920928955078125e-7));
  visibilityNodes[at]=WaterVisibilityNode(lo-pad,1u,hi+pad,0u);
}
@compute @workgroup_size(64) fn waterVisibilityParents(@builtin(global_invocation_id) id:vec3u){
  let side=visibilityLevel.side;let i=id.x;
  if(i>=side*side){return;}
  let at=visibilityLevel.offset+i;
  if(at>=arrayLength(&visibilityNodes)){return;}
  visibilityNodes[at]=waterVisibilityEmpty();
  let childSide=visibilityLevel.childSide;
  let first=visibilityLevel.childOffset+2u*(i/side)*childSide+2u*(i%side);
  if(childSide!=2u*side||first+childSide+1u>=arrayLength(&visibilityNodes)){return;}
  let a=visibilityNodes[first];let b=visibilityNodes[first+1u];
  let c=visibilityNodes[first+childSide];let d=visibilityNodes[first+childSide+1u];
  if((a.valid&b.valid&c.valid&d.valid&1u)==0u){return;}
  visibilityNodes[at]=WaterVisibilityNode(min(min(a.lo,b.lo),min(c.lo,d.lo)),
    (childSide<<1u)|1u,max(max(a.hi,b.hi),max(c.hi,d.hi)),first);
}
`;

/** Status: 0 unresolved/invalid/budget, 1 clear, 2 an actual mesh triangle blocks. */
export function createWaterSurfaceVisibilityQuerySource({includeMesh=true,group=1,binding=0,signedLaunch=false,positionLeaves=false}={}){
  if(typeof includeMesh!=='boolean')throw TypeError('water visibility includeMesh');
  if(!Number.isSafeInteger(group)||group<0||group>0xffffffff)
    throw RangeError('water visibility group');
  if(!Number.isSafeInteger(binding)||binding<0||binding>0xffffffff)
    throw RangeError('water visibility binding');
  if(typeof signedLaunch!=='boolean')throw TypeError('water visibility signedLaunch');
  if(typeof positionLeaves!=='boolean')throw TypeError('water visibility positionLeaves');
  return (includeMesh?waterSurfaceMeshSource:'')+(positionLeaves?waterSurfacePositionSource:'')+waterVisibilityNodeSource+/* wgsl */`
@group(${group}) @binding(${binding}) var<storage,read> visibilityNodes:array<WaterVisibilityNode>;
fn waterVisibilityBox(origin:vec3f,direction:vec3f,lo:vec3f,hi:vec3f,tMin:f32,tMax:f32)->bool {
  var enter=tMin;var exit=tMax;
  for(var axis=0u;axis<3u;axis++){
    if(direction[axis]==0.0){
      if(origin[axis]<lo[axis]||origin[axis]>hi[axis]){return false;}
    }else{
      let a=(lo[axis]-origin[axis])/direction[axis];
      let b=(hi[axis]-origin[axis])/direction[axis];
      enter=max(enter,min(a,b));exit=min(exit,max(a,b));
      if(exit<enter){return false;}
    }
  }
  return true;
}
fn waterVisibilityTriangle(origin:vec3f,direction:vec3f,a:vec3f,b:vec3f,c:vec3f,tMin:f32,tMax:f32)->u32 {
  let e1=b-a;let e2=c-a;let n=cross(e1,e2);
  if(all(n==vec3f(0.0))){return 1u;}
  let p=cross(direction,e2);let determinant=dot(e1,p);
  if(determinant==0.0){return select(1u,0u,dot(n,origin-a)==0.0);}
  let inv=1.0/determinant;let q0=origin-a;
  let u=dot(q0,p)*inv;let q=cross(q0,e1);
  let v=dot(direction,q)*inv;let distance=dot(e2,q)*inv;
  if(!all(abs(vec3f(u,v,distance))<=vec3f(3.402823466e38))){return 0u;}
  if(u<0.0||v<0.0||u+v>1.0||distance<=tMin||distance>=tMax){return 1u;}
  return 2u;
}
fn waterSurfaceOcclusionExcept(origin:vec3f,direction:vec3f,tMin:f32,tMax:f32,maxVisits:u32,launchTriangle:u32)->u32 {
  if(!all(abs(origin)<=vec3f(1e6))||abs(dot(direction,direction)-1.0)>1e-4
    ||!all(abs(direction)<=vec3f(1.0))||!(tMin>=0.0)||!(tMax>tMin)||tMax>1e6
    ||maxVisits==0u||maxVisits>4096u){return 0u;}
  let resolution=waterSurfaceMesh.resolution;
  if(resolution<2u||resolution>1024u||(resolution&(resolution-1u))!=0u){return 0u;}
  var side=resolution;var root=0u;
  for(var level=0u;level<11u;level++){
    if(side==1u){break;}
    root+=side*side;side/=2u;
  }
  if(root>=arrayLength(&visibilityNodes)){return 0u;}
  var stack:array<u32,32>;stack[0]=root;var count=1u;
  for(var visit=0u;visit<maxVisits;visit++){
    if(count==0u){return 1u;}
    count-=1u;let at=stack[count];
    if(at>=arrayLength(&visibilityNodes)){return 0u;}
    let node=visibilityNodes[at];
    if((node.valid&1u)==0u||!all(abs(node.lo)<=vec3f(3.402823466e38))
      ||!all(abs(node.hi)<=vec3f(3.402823466e38))||any(node.lo>node.hi)){return 0u;}
    if(!waterVisibilityBox(origin,direction,node.lo,node.hi,tMin,tMax)){continue;}
    let childSide=node.valid>>1u;
    if(childSide==0u){
      if(at>=resolution*resolution){return 0u;}
      let first=(at/resolution)*(resolution+1u)+at%resolution;
      ${positionLeaves?`// The checked leaf was built from four valid full vertices this frame.
      let pa=waterSurfacePosition(first);let pb=waterSurfacePosition(first+1u);
      let pc=waterSurfacePosition(first+resolution+1u);let pd=waterSurfacePosition(first+resolution+2u);
      if(pa.w==0.0||pb.w==0.0||pc.w==0.0||pd.w==0.0){return 0u;}
      let a=WaterSurfaceVertex(pa.xyz,vec3f(0),0.0,1u);let b=WaterSurfaceVertex(pb.xyz,vec3f(0),0.0,1u);
      let c=WaterSurfaceVertex(pc.xyz,vec3f(0),0.0,1u);let d=WaterSurfaceVertex(pd.xyz,vec3f(0),0.0,1u);`: `let a=waterSurfaceVertex(first);let b=waterSurfaceVertex(first+1u);
      let c=waterSurfaceVertex(first+resolution+1u);let d=waterSurfaceVertex(first+resolution+2u);
      if(a.valid==0u||b.valid==0u||c.valid==0u||d.valid==0u){return 0u;}`}
      var one=1u;var two=1u;
      if(launchTriangle!=2u*at){one=waterVisibilityTriangle(origin,direction,a.position,c.position,b.position,tMin,tMax);}
      if(launchTriangle!=2u*at+1u){two=waterVisibilityTriangle(origin,direction,b.position,c.position,d.position,tMin,tMax);}
      if(one==2u||two==2u){return 2u;}
      if(one==0u||two==0u){return 0u;}
    }else{
      if(count+4u>32u||node.child+childSide+1u>=arrayLength(&visibilityNodes)){return 0u;}
      stack[count]=node.child;stack[count+1u]=node.child+1u;
      stack[count+2u]=node.child+childSide;stack[count+3u]=node.child+childSide+1u;
      count+=4u;
    }
  }
  return select(0u,1u,count==0u);
}
fn waterSurfaceOcclusion(origin:vec3f,direction:vec3f,tMin:f32,tMax:f32,maxVisits:u32)->u32 {
  return waterSurfaceOcclusionExcept(origin,direction,tMin,tMax,maxVisits,0xffffffffu);
}
fn ${signedLaunch?'waterSurfaceOcclusionFromSurfaceSide':'waterSurfaceOcclusionFromSurface'}(origin:vec3f,direction:vec3f,tMax:f32,maxVisits:u32,grid:vec2f${signedLaunch?',outward:bool':''})->u32 {
  let launch=waterSurfaceLaunchTriangle(grid);
  if(launch.y==0u){return 0u;}
  let r=waterSurfaceMesh.resolution;let cell=vec2u(floor(grid));
  let local=grid-vec2f(cell);let first=cell.y*(r+1u)+cell.x;
  let a=waterSurfaceVertex(first);let b=waterSurfaceVertex(first+1u);
  let c=waterSurfaceVertex(first+r+1u);let d=waterSurfaceVertex(first+r+2u);
  if(a.valid==0u||b.valid==0u||c.valid==0u||d.valid==0u){return 0u;}
  var expected=a.position*(1.0-local.x-local.y)+b.position*local.x+c.position*local.y;
  var normal=cross(c.position-a.position,b.position-a.position);
  if((launch.x&1u)!=0u){
    expected=b.position*(1.0-local.y)+c.position*(1.0-local.x)+d.position*(local.x+local.y-1.0);
    normal=cross(c.position-b.position,d.position-b.position);
  }
  let scale=max(vec3f(1.0),max(max(abs(a.position),abs(b.position)),max(abs(c.position),abs(d.position))));
  // Grid interpolation is in index space: near the patch centre, its ULP
  // is much larger than the local world-position ULP after subtracting r/2.
  var edgeU=b.position-a.position;var edgeV=c.position-a.position;
  if((launch.x&1u)!=0u){edgeU=d.position-c.position;edgeV=d.position-b.position;}
  let gridUncertainty=8.0*1.1920928955078125e-7*max(1.0,max(abs(grid.x),abs(grid.y)));
  let uncertainty=scale*vec3f(8.0*1.1920928955078125e-7)+gridUncertainty*(abs(edgeU)+abs(edgeV));
  ${signedLaunch?`let orientation=dot(normal,direction);
  if(!all(abs(origin-expected)<=uncertainty)||!(select(-orientation,orientation,outward)>0.0)){return 0u;}`:'if(!all(abs(origin-expected)<=uncertainty)||!(dot(normal,direction)>0.0)){return 0u;}'}
  return waterSurfaceOcclusionExcept(origin,direction,0.0,tMax,maxVisits,launch.x);
}
`+(signedLaunch?/* wgsl */`fn waterSurfaceOcclusionFromSurface(origin:vec3f,direction:vec3f,tMax:f32,maxVisits:u32,grid:vec2f)->u32 {
  return waterSurfaceOcclusionFromSurfaceSide(origin,direction,tMax,maxVisits,grid,true);
}
`:'');
}

export const waterSurfaceVisibilityQuerySource=createWaterSurfaceVisibilityQuerySource();
