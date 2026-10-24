import {waterCascadeGeometrySource,withFoldedTriangleValidation} from '../../engine/water/spectral-cascade-geometry.mjs';
import {extractUniqueFunction} from '../../engine/water/wgsl-function-source.mjs';

// Requires the generated mesh/vertex-pulling bindings. This authenticates raster
// support and reconstructs a logical affine surface point. It does NOT certify
// an outgoing segment or authorize skipping a triangle in an arbitrary ray query.
export function createWaterRasterWitnessSource({includeTrianglePrimitive=true,foldedSurface=false}={}){
  if(typeof includeTrianglePrimitive!=='boolean')throw TypeError('raster witness primitive option');
  if(typeof foldedSurface!=='boolean')throw TypeError('raster witness surface mode');
  return (includeTrianglePrimitive?withFoldedTriangleValidation(extractUniqueFunction(waterCascadeGeometrySource,'waterCascadeTriangleValid'),foldedSurface):'')+/* wgsl */`
struct WaterRasterWitness {
  valid:u32, triangle:u32, uv:vec2f,
  point:vec3f, error:f32,
  normal:vec3f, pad:f32,
}
fn waterRasterWitness(triangle:u32,bary:vec3f,position:vec3f)->WaterRasterWitness {
  let unknown=WaterRasterWitness(0u,0u,vec2f(0.0),vec3f(0.0),0.0,vec3f(0.0),0.0);
  let indexCount=arrayLength(&generatedIndices);
  if(indexCount%3u!=0u||triangle>=indexCount/3u
    ||generatedMesh.vertexCount>arrayLength(&generatedVertices)
    ||generatedMesh.vertexCount>arrayLength(&basePositions)
    ||!all(abs(position)<=vec3f(1e6))||!all(abs(bary)<=vec3f(1.0))){return unknown;}
  let sum=bary.x+bary.y+bary.z;
  let baryError=16.0*1.1920928955078125e-7;
  if(abs(sum-1.0)>baryError||any(bary<=vec3f(baryError))){return unknown;}
  let ids=vec3u(generatedIndices[triangle*3u],generatedIndices[triangle*3u+1u],generatedIndices[triangle*3u+2u]);
  if(any(ids>=vec3u(generatedMesh.vertexCount))){return unknown;}
  var corners:array<vec3f,3>;
  for(var corner=0u;corner<3u;corner++){
    let vertex=generatedVertices[ids[corner]];
    if(vertex.position.w!=1.0||!generatedFinite4(vertex.position)||!generatedFinite4(vertex.normalJac)
      ||!all(abs(vertex.position.xyz)<=vec3f(1e6))){return unknown;}
    corners[corner]=vertex.position.xyz;
  }
  let a=corners[0];let b=corners[1];let c=corners[2];
  if(!waterCascadeTriangleValid(a,b,c)){return unknown;}
  let uv=bary.yz/sum;let u=b-a;let v=c-a;
  let point=a+u*uv.x+v*uv.y;
  let scale=max(vec3f(1.0),max(abs(position),max(abs(a),max(abs(b),abs(c)))));
  let error=32.0*1.1920928955078125e-7*scale
    +8.0*1.1920928955078125e-7*(abs(u)*abs(uv.x)+abs(v)*abs(uv.y));
  if(!all(abs(point)<=vec3f(1e6))||!all(abs(position-point)<=error)){return unknown;}
  let normal=cross(u,v);let normalScale=max(abs(normal.x),max(abs(normal.y),abs(normal.z)));
  if(!(normalScale>0.0)||!generatedFinite4(vec4f(normal,0.0))){return unknown;}
  return WaterRasterWitness(1u,triangle,uv,point,max(error.x,max(error.y,error.z)),normalize(normal/normalScale),0.0);
}
`;
}
export const waterRasterWitnessSource=createWaterRasterWitnessSource();
