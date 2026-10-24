// Numerical CPU reference, not a GPU certificate. The immutable production
// base mesh is a full convex square with welded topology and dyadic coordinates.
export function measureHeightfieldGeometry({vertices,positions,indices}){
  if(!(vertices instanceof Float32Array)||vertices.length%8||!(positions instanceof Float32Array)
    ||positions.length!==vertices.length/4||!(indices instanceof Uint32Array)||!indices.length||indices.length%3)
    throw TypeError('heightfield geometry ABI');
  let displacement=0,height=0;
  for(let triangle=0;triangle<indices.length;triangle+=3){
    const ids=Array.from(indices.subarray(triangle,triangle+3));
    if(ids.some(id=>id>=vertices.length/8))throw RangeError('heightfield index');
    if(ids.some(id=>vertices[id*8+3]!==1||!vertices.subarray(id*8,id*8+8).every(Number.isFinite)))
      throw RangeError('heightfield vertex');
    const [a,b,c]=ids,base=(id,axis)=>positions[id*2+axis];
    const bx=base(b,0)-base(a,0),bz=base(b,1)-base(a,1),cx=base(c,0)-base(a,0),cz=base(c,1)-base(a,1);
    const determinant=bx*cz-bz*cx;
    if(!(determinant<0)||!Number.isInteger(Math.log2(-determinant)))throw RangeError('heightfield base determinant');
    const gradients=[];
    for(let axis=0;axis<3;axis++){
      let e1=vertices[b*8+axis]-vertices[a*8+axis],e2=vertices[c*8+axis]-vertices[a*8+axis];
      if(axis===0){e1-=bx;e2-=cx;}if(axis===2){e1-=bz;e2-=cz;}
      gradients.push([(e1*cz-e2*bz)/determinant,(e2*bx-e1*cx)/determinant]);
    }
    displacement=Math.max(displacement,...[gradients[0],gradients[2]].map(row=>Math.abs(row[0])+Math.abs(row[1])));
    height=Math.max(height,Math.abs(gradients[1][0])+Math.abs(gradients[1][1]));
  }
  return Object.freeze({displacement,height,triangles:indices.length/3});
}

// Guards are intentionally stronger than ordinary geometry admission. If a
// bound is unsupported, consumers get no certificate, not a different surface.
export const heightfieldCertificateSource=/* wgsl */`
struct Vertex { position:vec4f, normalJac:vec4f }
struct Info { vertices:u32, triangles:u32, pad0:u32, pad1:u32 }
@group(0) @binding(0) var<storage,read> vertices:array<Vertex>;
@group(0) @binding(1) var<storage,read> indices:array<u32>;
@group(0) @binding(2) var<storage,read> base:array<vec2f>;
@group(0) @binding(3) var<storage,read_write> certificate:array<atomic<u32>>;
@group(0) @binding(4) var<uniform> info:Info;
fn certificateValue(v:vec3f)->bool {
  let bits=bitcast<vec3u>(v)&vec3u(0x7fffffffu);
  return all(bits<=vec3u(0x49800000u))&&all((bits==vec3u(0u))|(bits>=vec3u(0x21800000u)));
}
fn certificateBad(){atomicAdd(&certificate[2],1u);}
@compute @workgroup_size(64) fn heightfieldCertificateMain(@builtin(global_invocation_id) id:vec3u){
  let t=id.x;if(t>=info.triangles){return;}
  if(arrayLength(&certificate)<4u){return;}
  if(t%64u==0u){atomicAdd(&certificate[3],min(64u,info.triangles-t));}
  if(info.vertices>arrayLength(&vertices)||info.vertices>arrayLength(&base)
    ||info.triangles>arrayLength(&indices)/3u){certificateBad();return;}
  let ids=vec3u(indices[t*3u],indices[t*3u+1u],indices[t*3u+2u]);
  if(any(ids>=vec3u(info.vertices))){certificateBad();return;}
  let a=vertices[ids.x];let b=vertices[ids.y];let c=vertices[ids.z];
  if(a.position.w!=1.0||b.position.w!=1.0||c.position.w!=1.0
    ||!certificateValue(a.position.xyz)||!certificateValue(b.position.xyz)||!certificateValue(c.position.xyz)){
    certificateBad();return;
  }
  let ba=base[ids.x];let bb=base[ids.y];let bc=base[ids.z];
  if(!all(abs(ba)<=vec2f(256.0))||!all(abs(bb)<=vec2f(256.0))||!all(abs(bc)<=vec2f(256.0))){certificateBad();return;}
  let p=bb-ba;let q=bc-ba;
  let determinant=p.x*q.y-p.y*q.x;let bits=bitcast<u32>(determinant);
  if((bits&0x80000000u)==0u||(bits&0x007fffffu)!=0u||abs(determinant)<0.00390625||abs(determinant)>16.0){certificateBad();return;}
  // Exact reciprocal of the admitted dyadic determinant, without division.
  let reciprocal=bitcast<f32>(((254u-((bits>>23u)&255u))<<23u)|0x80000000u);
  let e1=b.position.xyz-a.position.xyz;let e2=c.position.xyz-a.position.xyz;
  let d1=e1-vec3f(p.x,0.0,p.y);let d2=e2-vec3f(q.x,0.0,q.y);
  if(!certificateValue(e1)||!certificateValue(e2)||!certificateValue(d1)||!certificateValue(d2)){
    certificateBad();return;
  }
  let eps=1.1920928955078125e-7;let pad=1.00000762939453125;
  let err1=16.0*eps*(abs(e1)+abs(d1))*pad;let err2=16.0*eps*(abs(e2)+abs(d2))*pad;
  let product1=d1*q.y;let product2=d2*p.y;let product3=d2*p.x;let product4=d1*q.x;
  let numerator1=product1-product2;let numerator2=product3-product4;
  let error1=(abs(q.y)*err1+abs(p.y)*err2+16.0*eps*(abs(product1)+abs(product2)+abs(numerator1)))*pad;
  let error2=(abs(p.x)*err2+abs(q.x)*err1+16.0*eps*(abs(product3)+abs(product4)+abs(numerator2)))*pad;
  let j1=numerator1*reciprocal;let j2=numerator2*reciprocal;
  let upper1=(abs(j1)+abs(reciprocal)*error1+16.0*eps*abs(j1))*pad;
  let upper2=(abs(j2)+abs(reciprocal)*error2+16.0*eps*abs(j2))*pad;
  let rows=(upper1+upper2)*pad;
  let k=max(rows.x,rows.z);let h=rows.y;
  if(!(k>=0.0)||!(h>=0.0)||k>1e6||h>1e6){certificateBad();return;}
  atomicMax(&certificate[0],bitcast<u32>(k));atomicMax(&certificate[1],bitcast<u32>(h));
}
`;
