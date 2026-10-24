import {waterCascadeGeometrySource} from '../../engine/water/spectral-cascade-geometry.mjs';
import {extractUniqueFunction} from '../../engine/water/wgsl-function-source.mjs';

// ABI: Frame48B, GeneratedVertex32B. Positions/center/radius use local meters;
// normalJac.xyz is a unit normal and .w is the displacement Jacobian.
// Host clears8status words;4errors,2ordered height extrema,2visited counts.
// Host binds >=32status bytes and dispatches max(1, ceil(count/64)).
// Order: immutable fields -> geometry -> validation -> status admission -> draw.
const records=/* wgsl */`
struct Frame {
  center:vec2f, radius:f32, vertexCount:u32,
  triangleCount:u32, pad0:u32, phaseOffset:vec2f,
  capOrigin:vec4f,
}
struct GeneratedVertex { position:vec4f, normalJac:vec4f }
`;
const finite=/* wgsl */`
fn cascadeFinite4(value:vec4f)->bool{
  return all(abs(value)<=vec4f(3.402823466e38));
}
`;

// Extract the authoritative primitive, including its body, rather than maintaining
// a second topology policy. Fail assembly if the shared declaration disappears.
const trianglePrimitive=extractUniqueFunction(waterCascadeGeometrySource,'waterCascadeTriangleValid');

export const geometrySource=records+/* wgsl */`
@group(0) @binding(0) var<storage,read> waterCascadeFields:array<vec2f>;
@group(0) @binding(1) var<storage,read> basePositions:array<vec2f>;
@group(0) @binding(2) var<storage,read_write> vertices:array<GeneratedVertex>;
@group(0) @binding(3) var<uniform> frame:Frame;
@group(0) @binding(4) var<storage,read_write> status:array<atomic<u32>>;
`+finite+waterCascadeGeometrySource+/* wgsl */`
fn cascadeInvalidVertex(index:u32){
  atomicAdd(&status[1],1u);
  atomicMax(&status[3],index+1u);
}
fn cascadeOrderedFloat(value:f32)->u32{
  let bits=bitcast<u32>(value);
  return select(~bits,bits^0x80000000u,(bits&0x80000000u)==0u);
}
fn cascadeGenerateVertex(index:u32)->GeneratedVertex{
  var result=GeneratedVertex(vec4f(0.0),vec4f(0.0));
  let buffersValid=arrayLength(&waterCascadeFields)>=589824u
    &&arrayLength(&basePositions)>=frame.vertexCount
    &&arrayLength(&vertices)>=frame.vertexCount;
  let frameValid=all(abs(frame.center)<=vec2f(1e6))
    &&all(frame.phaseOffset>=vec2f(0.0))&&all(frame.phaseOffset<vec2f(512.0))
    &&all(abs(frame.capOrigin.xy)<=vec2f(1.0))&&frame.capOrigin.z>=0.0625&&frame.capOrigin.z<=1.0
    &&abs(frame.capOrigin.w)<=4096.0
    &&(frame.radius==0.0||(frame.radius>=512.0&&frame.radius<=3.402823466e38));
  if(buffersValid&&frameValid){
    let base=basePositions[index];
    if(all(abs(base+frame.center)<=vec2f(1e6))){
      let sampled=waterCascadeVertexChart(base+frame.center,frame.center,frame.radius,frame.phaseOffset,frame.capOrigin);
      let position=vec4f(sampled.position,1.0);
      let normalJac=vec4f(sampled.normal,sampled.jacobian);
      if(sampled.valid==1u&&cascadeFinite4(position)&&cascadeFinite4(normalJac)){
        result=GeneratedVertex(position,normalJac);
      }
    }
  }
  return result;
}
@compute @workgroup_size(64)
fn cascadeGeometryMain(@builtin(global_invocation_id) id:vec3u){
  let index=id.x;
  if(frame.vertexCount==0u){if(index==0u){cascadeInvalidVertex(0u);}return;}
  if(index>=frame.vertexCount){return;}
  if(index%64u==0u){atomicAdd(&status[6],min(64u,frame.vertexCount-index));}
  let result=cascadeGenerateVertex(index);
  if(result.position.w!=1.0){cascadeInvalidVertex(index);}
  if(index<arrayLength(&vertices)){vertices[index]=result;}
  if(result.position.w==1.0){
    atomicMax(&status[4],cascadeOrderedFloat(result.position.y));
    atomicMax(&status[5],cascadeOrderedFloat(-result.position.y));
  }
}
`;

export const validationSource=records+/* wgsl */`
@group(0) @binding(0) var<storage,read> vertices:array<GeneratedVertex>;
@group(0) @binding(1) var<storage,read> indices:array<u32>;
@group(0) @binding(2) var<storage,read_write> status:array<atomic<u32>>;
@group(0) @binding(3) var<uniform> frame:Frame;
`+finite+trianglePrimitive+/* wgsl */`
fn cascadeInvalidTriangle(index:u32){
  atomicAdd(&status[0],1u);
  atomicMax(&status[2],index+1u);
}
@compute @workgroup_size(64)
fn cascadeValidateMain(@builtin(global_invocation_id) id:vec3u){
  let triangle=id.x;
  if(frame.triangleCount==0u){
    if(triangle==0u){cascadeInvalidTriangle(0u);}
    return;
  }
  if(triangle>=frame.triangleCount){return;}
  if(triangle%64u==0u){atomicAdd(&status[7],min(64u,frame.triangleCount-triangle));}
  // Divide before multiplying so malformed counts cannot wrap index arithmetic.
  if(frame.vertexCount==0u||arrayLength(&vertices)<frame.vertexCount
    ||arrayLength(&indices)/3u<frame.triangleCount){
    cascadeInvalidTriangle(triangle);return;
  }
  let offset=triangle*3u;
  let a=indices[offset];let b=indices[offset+1u];let c=indices[offset+2u];
  if(a>=frame.vertexCount||b>=frame.vertexCount||c>=frame.vertexCount){
    cascadeInvalidTriangle(triangle);return;
  }
  let va=vertices[a];let vb=vertices[b];let vc=vertices[c];
  if(va.position.w!=1.0||vb.position.w!=1.0||vc.position.w!=1.0
    ||!cascadeFinite4(va.normalJac)||!cascadeFinite4(vb.normalJac)||!cascadeFinite4(vc.normalJac)
    ||!waterCascadeTriangleValid(va.position.xyz,vb.position.xyz,vc.position.xyz)){
    cascadeInvalidTriangle(triangle);
  }
}
`;

// Diagnostic geometry only, not optical water. Host uses drawIndexed/cullMode:none
// only after successful validation; Camera projects the same local-meter frame.
export const diagnosticDrawSource=records+/* wgsl */`
struct Camera { viewProjection:mat4x4f }
@group(0) @binding(0) var<storage,read> generatedVertices:array<GeneratedVertex>;
@group(0) @binding(1) var<uniform> camera:Camera;
struct DiagnosticVertex {
  @builtin(position) position:vec4f,
  @location(0) normal:vec3f,
}
@vertex fn cascadeDiagnosticVS(@builtin(vertex_index) index:u32)->DiagnosticVertex{
  var output=DiagnosticVertex(vec4f(2.0,2.0,2.0,1.0),vec3f(0.0,1.0,0.0));
  if(index>=arrayLength(&generatedVertices)){return output;}
  let vertex=generatedVertices[index];
  if(vertex.position.w!=1.0){return output;}
  output.position=camera.viewProjection*vec4f(vertex.position.xyz,1.0);
  output.normal=vertex.normalJac.xyz;
  return output;
}
@fragment fn cascadeDiagnosticFS(input:DiagnosticVertex)->@location(0) vec4f{
  let normal=normalize(input.normal);
  let light=0.25+0.75*abs(dot(normal,normalize(vec3f(0.4,1.0,0.3))));
  let blue=vec3f(0.04,0.32,0.75);
  return vec4f(mix(blue,normal*0.5+vec3f(0.5),0.25)*light,1.0);
}
`;
