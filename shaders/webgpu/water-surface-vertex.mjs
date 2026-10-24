/** Shared indexed surface camera, varyings and motion-aware vertex producer. */
export function createWaterSurfaceVertexSource({gbuffer=false,meshVisibility=false,reprojection=false,generatedGeometry=false,triangleWitness=false}={}){
  if(typeof triangleWitness!=='boolean'||triangleWitness&&!generatedGeometry)throw TypeError('Triangle witness requires generated geometry');
  if(typeof generatedGeometry!=='boolean')throw TypeError('generatedGeometry must be boolean');
  if(generatedGeometry&&reprojection)throw TypeError('Generated geometry does not support surface reprojection');
  if(typeof reprojection!=='boolean'||reprojection&&!gbuffer)throw TypeError('Water reprojection vertex requires GBuffer');
  if(typeof gbuffer!=='boolean'||typeof meshVisibility!=='boolean')throw TypeError('water vertex modes must be boolean');
  if(generatedGeometry&&meshVisibility)throw TypeError('Generated geometry does not support regular-grid visibility');
  if(generatedGeometry)return createGeneratedWaterSurfaceVertexSource({gbuffer,triangleWitness});
  return `
struct SurfaceCamera { viewProjection:mat4x4f ${gbuffer?', previousViewProjection:mat4x4f, normalToRender:mat4x4f, motion:vec4f':''} }
@group(1) @binding(0) var<uniform> surfaceCamera:SurfaceCamera;
${reprojection?'@group(0) @binding(6) var<storage,read> surfaceReprojectionIndices:array<u32>;':''}
${gbuffer?`
@group(0) @binding(3) var<storage,read> waterPreviousFields:array<vec2f>;
fn waterSurfacePreviousPosition(index:u32)->vec4f{
  let n=waterSurfaceMesh.size;let r=waterSurfaceMesh.resolution;
  let grid=vec2u(index%(r+1u),index/(r+1u));let cell=grid*(n/r);
  let at=(cell.y%n)*n+cell.x%n;let count=n*n;
  let base=(vec2f(grid)/f32(r)-vec2f(.5))*waterSurfaceMesh.patchLength;
  return waterSurfaceDisplacedPosition(base,waterPreviousFields[at].x,
    vec2f(waterPreviousFields[count+at].x,waterPreviousFields[2u*count+at].x));
}`:''}
struct SurfaceVaryings {
  ${gbuffer?'@invariant ':''}@builtin(position) position:vec4f,
  @location(0) normal:vec3f,
  @location(1) valid:f32,
  @location(2) localPosition:vec3f,
  ${gbuffer?'@location(3) previousClip:vec4f, @location(4) currentClip:vec4f,':''}
  @location(5) launchGrid:vec2f,
  ${reprojection?'@location(6) previousValid:f32,':''}
}
@vertex fn waterSurfaceVS(@builtin(vertex_index) index:u32)->SurfaceVaryings {
  ${reprojection?'let meshIndex=surfaceReprojectionIndices[index];':''}
  let vertex=waterSurfaceVertex(${reprojection?'meshIndex':'index'});
  let clip=surfaceCamera.viewProjection*vec4f(vertex.position,1.0);
  ${gbuffer?`var previousClip=clip;
  ${reprojection?'var previousValid=0.0;':''}
  if(surfaceCamera.motion.x>0.5){
    let previous=waterSurfacePreviousPosition(${reprojection?'meshIndex':'index'});
    if(previous.w>0.5){previousClip=surfaceCamera.previousViewProjection*vec4f(previous.xyz,1.0);${reprojection?'previousValid=1.0;':''}}
    ${reprojection?`let first=(index/3u)*3u;
    for(var k=0u;k<3u;k++){
      let peer=waterSurfacePreviousPosition(surfaceReprojectionIndices[first+k]);
      if(!(peer.w>0.5)){previousValid=0.0;}
    }`:''}
  }`:''}
  ${meshVisibility?'':`let grid=vec2f(vec2u(${reprojection?'meshIndex':'index'}%(waterSurfaceMesh.resolution+1u),${reprojection?'meshIndex':'index'}/(waterSurfaceMesh.resolution+1u)));`}
  return SurfaceVaryings(clip,vertex.normal,f32(vertex.valid),vertex.position${gbuffer?',previousClip,clip':''},${meshVisibility?'waterSurfaceGridCoordinate(index)':'grid'}${reprojection?',previousValid':''});
}
`;
}

// Producer positions and base coordinates are local metres, not grid indices.
// Host admission owns triangle validity and matching immutable buffer leases.
// ABI: GeneratedVertex 32B, base position 8B, GeneratedMesh uniform 16B.
export const waterGeneratedSurfaceMeshSource=/* wgsl */`
struct GeneratedVertex { position:vec4f, normalJac:vec4f }
struct GeneratedMesh { center:vec2f, vertexCount:u32, pad:u32 }
@group(0) @binding(0) var<storage,read> generatedVertices:array<GeneratedVertex>;
@group(0) @binding(1) var<storage,read> basePositions:array<vec2f>;
@group(0) @binding(2) var<uniform> generatedMesh:GeneratedMesh;
fn generatedFinite4(value:vec4f)->bool { return all(abs(value)<=vec4f(3.402823466e38)); }
`;

function createGeneratedWaterSurfaceVertexSource({gbuffer,triangleWitness}){
  return /* wgsl */`
struct SurfaceCamera { viewProjection:mat4x4f ${gbuffer?', previousViewProjection:mat4x4f, normalToRender:mat4x4f, motion:vec4f':''} }
@group(1) @binding(0) var<uniform> surfaceCamera:SurfaceCamera;
${gbuffer?'@group(0) @binding(3) var<storage,read> previousGeneratedVertices:array<GeneratedVertex>;':''}${triangleWitness?'\n@group(0) @binding(4) var<storage,read> generatedIndices:array<u32>;':''}
struct SurfaceVaryings {
  ${gbuffer?'@invariant ':''}@builtin(position) position:vec4f,
  @location(0) normal:vec3f,
  @location(1) valid:f32,
  @location(2) localPosition:vec3f,
  ${gbuffer?'@location(3) previousClip:vec4f, @location(4) currentClip:vec4f,':''}
  @location(5) launchGrid:vec2f,${triangleWitness?'\n  @location(6) @interpolate(flat) launchTriangle:u32, @location(7) launchBary:vec3f,':''}
}
@vertex fn waterSurfaceVS(@builtin(vertex_index) ${triangleWitness?'drawIndex':'index'}:u32)->SurfaceVaryings {
  let rejected=vec4f(0.0,0.0,0.0,1.0);
  var output=SurfaceVaryings(rejected,vec3f(0.0),0.0,vec3f(0.0)${gbuffer?',rejected,rejected':''},vec2f(0.0)${triangleWitness?',0xffffffffu,vec3f(0.0)':''});${triangleWitness?`
  if(drawIndex>=arrayLength(&generatedIndices)||arrayLength(&generatedIndices)%3u!=0u){return output;}
  let index=generatedIndices[drawIndex];`:''}
  if(index>=generatedMesh.vertexCount||index>=arrayLength(&generatedVertices)
    ||index>=arrayLength(&basePositions)){return output;}
  let vertex=generatedVertices[index];
  let base=basePositions[index];
  if(!(vertex.position.w>0.5)||!generatedFinite4(vertex.position)||!generatedFinite4(vertex.normalJac)
    ||!generatedFinite4(vec4f(base,generatedMesh.center))
    ||!any(abs(vertex.normalJac.xyz)>vec3f(0.0))){return output;}
  let launch=base+generatedMesh.center;
  let clip=surfaceCamera.viewProjection*vec4f(vertex.position.xyz,1.0);
  if(!generatedFinite4(vec4f(launch,0.0,0.0))||!generatedFinite4(clip)){return output;}
  output.position=clip;output.normal=vertex.normalJac.xyz;output.valid=1.0;
  output.localPosition=vertex.position.xyz;output.launchGrid=launch;${triangleWitness?`
  output.launchTriangle=drawIndex/3u;
  output.launchBary[drawIndex%3u]=1.0;`:''}
  ${gbuffer?`output.currentClip=clip;output.previousClip=clip;
  // Host MUST reset motion.x when mesh center/topology or vertex correspondence changes.
  // This is actual prior geometry motion, not arbitrary-triangle temporal history.
  if(surfaceCamera.motion.x>0.5&&index<arrayLength(&previousGeneratedVertices)){
    let previous=previousGeneratedVertices[index];
    if(previous.position.w>0.5&&generatedFinite4(previous.position)&&generatedFinite4(previous.normalJac)){
      let previousClip=surfaceCamera.previousViewProjection*vec4f(previous.position.xyz,1.0);
      if(generatedFinite4(previousClip)){output.previousClip=previousClip;}
    }
  }`:''}
  return output;
}
`;
}
