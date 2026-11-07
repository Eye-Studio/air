// QA world-ray projection envelope, not a clearance/skip or portable certificate.
const scalar = v => Number.isFinite(v) && Math.fround(v) === v && Math.abs(v) <= 1e9;
export function buildReliefWorldDomainStage(frame) {
  if (!(frame instanceof Float32Array || Array.isArray(frame) && Object.isFrozen(frame))
    || frame.buffer instanceof SharedArrayBuffer || frame.length !== 32 || !Array.from(frame).every(scalar)
    || frame[3] <= 12000 || frame[7] < 3 || frame[11] < 3 || frame[15] <= 0) throw TypeError('Owned bounded point frame required');
  const f = Array.from(frame), value = i => `qaDScalar(qaWorldFrame.words[${Math.floor(i / 4)}u][${i % 4}u])`;
  const vector = at => `array<vec2f, 3>(${[0, 1, 2].map(i => value(at + i)).join(', ')})`;
  const code = `// Operation-tree/partial contraction model only. No arbitrary reassociation proof.
// WGSL20260825: atan2 4096ULP, divide2.5ULP, inverseSqrt2ULP.
var<private> qaDValid: bool;
fn qaDFinite(x: f32) -> bool { return (bitcast<u32>(x) & 0x7f800000u) != 0x7f800000u && abs(x) <= 1e30; }
fn qaDDown(x: f32) -> f32 {
  let bits = bitcast<u32>(x); let magnitude = bits & 0x7fffffffu;
  if (magnitude < 0x00800000u) { return bitcast<f32>(0x80800000u); }
  if (magnitude == 0x00800000u && (bits & 0x80000000u) == 0u) { return 0.0; }
  return bitcast<f32>(select(bits - 1u, bits + 1u, (bits & 0x80000000u) != 0u));
}
fn qaDUp(x: f32) -> f32 {
  let bits = bitcast<u32>(x); let magnitude = bits & 0x7fffffffu;
  if (magnitude < 0x00800000u) { return bitcast<f32>(0x00800000u); }
  if (magnitude == 0x00800000u && (bits & 0x80000000u) != 0u) { return 0.0; }
  return bitcast<f32>(select(bits + 1u, bits - 1u, (bits & 0x80000000u) != 0u));
}
fn qaDRange(a: vec2f) -> vec2f {
  if (!qaDFinite(a.x) || !qaDFinite(a.y) || a.x > a.y) { qaDValid = false; return vec2f(0.0); }
  var result = a;
  let lo = bitcast<u32>(a.x) & 0x7fffffffu; let hi = bitcast<u32>(a.y) & 0x7fffffffu;
  if ((lo > 0u && lo < 0x00800000u) || (hi > 0u && hi < 0x00800000u)) {
    result = vec2f(min(a.x, bitcast<f32>(0x80800000u)), max(a.y, bitcast<f32>(0x00800000u)));
  }
  return result;
}
fn qaDScalar(x: f32) -> vec2f { return qaDRange(vec2f(x)); }
fn qaDHull(a: vec2f, b: vec2f) -> vec2f { return qaDRange(vec2f(min(a.x, b.x), max(a.y, b.y))); }
fn qaDAdd(a: vec2f, b: vec2f) -> vec2f {
  if (all(a == vec2f(0.0))) { return b; } if (all(b == vec2f(0.0))) { return a; }
  return qaDRange(vec2f(qaDDown(a.x + b.x), qaDUp(a.y + b.y)));
}
fn qaDSub(a: vec2f, b: vec2f) -> vec2f { return qaDAdd(a, vec2f(-b.y, -b.x)); }
fn qaDMul(a: vec2f, b: vec2f) -> vec2f {
  if (all(a == vec2f(0.0)) || all(b == vec2f(0.0))) { return vec2f(0.0); }
  let p = vec4f(a.x*b.x, a.x*b.y, a.y*b.x, a.y*b.y);
  if (!all(vec4<bool>(qaDFinite(p.x), qaDFinite(p.y), qaDFinite(p.z), qaDFinite(p.w)))) { qaDValid = false; return vec2f(0.0); }
  return qaDRange(vec2f(qaDDown(min(min(p.x,p.y),min(p.z,p.w))), qaDUp(max(max(p.x,p.y),max(p.z,p.w)))));
}
fn qaDSpacing(a: vec2f) -> f32 {
  let exponent = (bitcast<u32>(max(abs(a.x), abs(a.y))) >> 23u) & 255u;
  // A normal allowance also contains every possible subnormal/FTZ result.
  if (exponent <= 23u) { return bitcast<f32>(0x00800000u); }
  return bitcast<f32>((exponent - 23u) << 23u);
}
fn qaDWiden(a: vec2f, count: f32) -> vec2f {
  let error = qaDUp(count * qaDSpacing(a));
  return qaDRange(vec2f(qaDDown(a.x-error), qaDUp(a.y+error)));
}
fn qaDDiv(a: vec2f, b: vec2f) -> vec2f {
  if (!(b.x >= bitcast<f32>(0x00800000u)) || b.y > 1e30) { qaDValid = false; return vec2f(0.0); }
  let q = vec4f(a.x/b.x, a.x/b.y, a.y/b.x, a.y/b.y);
  if (!all(vec4<bool>(qaDFinite(q.x),qaDFinite(q.y),qaDFinite(q.z),qaDFinite(q.w)))) { qaDValid = false; return vec2f(0.0); }
  let observed = vec2f(min(min(q.x,q.y),min(q.z,q.w)),max(max(q.x,q.y),max(q.z,q.w)));
  // 2.5ULP endpoint oracle:6ULP observed covers real values across a binade;
  // then3ULP of that enclosing range covers the canonical division result.
  return qaDWiden(qaDWiden(observed,6.0),3.0);
}
fn qaDSqrt(a: vec2f) -> vec2f {
  if (!(a.x >= bitcast<f32>(0x00800000u))) { qaDValid = false; return vec2f(0.0); }
  let inverse = vec2f(inverseSqrt(a.y), inverseSqrt(a.x));
  if (!qaDFinite(inverse.x) || !qaDFinite(inverse.y)) { qaDValid = false; return vec2f(0.0); }
  // Own inverseSqrt approximation4ULP, then canonical inverseSqrt2ULP.
  return qaDDiv(vec2f(1.0),qaDWiden(qaDWiden(inverse,4.0),2.0));
}
fn qaDDot(a: array<vec2f,3>, b: array<vec2f,3>) -> vec2f {
  let p = array<vec2f,3>(qaDMul(a[0],b[0]),qaDMul(a[1],b[1]),qaDMul(a[2],b[2]));
  let x = qaDAdd(qaDAdd(p[0],p[1]),p[2]);
  let y = qaDAdd(qaDAdd(p[0],p[2]),p[1]);
  let z = qaDAdd(qaDAdd(p[1],p[2]),p[0]);
  return qaDHull(qaDHull(x,y),z);
}
fn qaDAtan(y: vec2f, x: vec2f) -> vec2f {
  let normal = bitcast<f32>(0x00800000u);
  if (!(x.x >= normal) || x.y > 1e30 || !((y.x >= normal) || (y.y <= -normal))) { qaDValid=false; return vec2f(0.0); }
  let v = vec4f(atan2(y.x,x.x),atan2(y.x,x.y),atan2(y.y,x.x),atan2(y.y,x.y));
  if (!all(vec4<bool>(qaDFinite(v.x),qaDFinite(v.y),qaDFinite(v.z),qaDFinite(v.w)))) { qaDValid=false; return vec2f(0.0); }
  let observed = vec2f(min(min(v.x,v.y),min(v.z,v.w)),max(max(v.x,v.y),max(v.z,v.w)));
  // The GPU oracle itself has4096ULP error:8192observedULP covers real
  // angles across a binade;4096more covers canonical atan2 over that range.
  return qaDWiden(qaDWiden(observed,8192.0),4096.0);
}
struct QaWorldInput { origin: vec3f, minimumT: f32, direction: vec3f, maximumT: f32, }
struct QaWorldOutput { positionLo: vec4f, positionHi: vec4f, coordinate: vec4f, }
struct QaWorldFrame { words: array<vec4f,8>, }
@group(0) @binding(0) var<storage,read> qaWorldInputs: array<QaWorldInput>;
@group(0) @binding(1) var<storage,read_write> qaWorldOutputs: array<QaWorldOutput>;
@group(0) @binding(2) var<uniform> qaWorldFrame: QaWorldFrame;
@compute @workgroup_size(64,1,1)
fn qaReliefWorldDomainMain(@builtin(global_invocation_id) gid: vec3u) {
  let id=gid.x; if (id>=min(arrayLength(&qaWorldInputs),arrayLength(&qaWorldOutputs))) { return; }
  qaWorldOutputs[id]=QaWorldOutput(vec4f(0.0),vec4f(0.0),vec4f(0.0));
  qaDValid=true; let sample=qaWorldInputs[id];
  if (!qaDFinite(sample.minimumT)||!qaDFinite(sample.maximumT)||sample.minimumT<0.0||sample.maximumT<sample.minimumT||sample.maximumT>1e9
    ||all(sample.direction==vec3f(0.0))) { return; }
  var position: array<vec2f,3>;
  for (var k=0u;k<3u;k++) {
    if (!qaDFinite(sample.origin[k])||!qaDFinite(sample.direction[k])||abs(sample.origin[k])>1e9||abs(sample.direction[k])>1e9) { return; }
    position[k]=qaDAdd(qaDScalar(sample.origin[k]),qaDMul(qaDScalar(sample.direction[k]),qaDRange(vec2f(sample.minimumT,sample.maximumT))));
  }
  if (!qaDValid) { return; }
  qaWorldOutputs[id].positionLo=vec4f(position[0].x,position[1].x,position[2].x,1.0);
  qaWorldOutputs[id].positionHi=vec4f(position[0].y,position[1].y,position[2].y,0.0);
  let q=array<vec2f,3>(qaDSub(position[0],${value(0)}),qaDSub(position[1],${value(1)}),qaDSub(position[2],${value(2)}));
  let x=qaDDot(q,${vector(4)}); let y=qaDDot(q,${vector(8)});
  let z=qaDAdd(${value(3)},qaDDot(q,${vector(12)}));
  let s=${value(20)}; let c=${value(21)};
  let h=qaDSub(qaDMul(c,z),qaDMul(s,y));
  if (!qaDValid || h.x<=0.0) { return; }
  let xx=qaDMul(x,x); let correction=qaDDiv(xx,qaDAdd(qaDSqrt(qaDAdd(qaDMul(h,h),xx)),h));
  let latitudeY=qaDSub(y,qaDMul(s,correction)); let latitudeX=qaDAdd(z,qaDMul(c,correction));
  let longitude=qaDAtan(x,h); let latitude=qaDAtan(latitudeY,latitudeX);
  let cx=qaDAdd(${value(16)},qaDMul(longitude,${value(18)}));
  let cy=qaDAdd(${value(17)},qaDMul(latitude,${value(19)}));
  if (!qaDValid) { return; }
  qaWorldOutputs[id].coordinate=vec4f(cx,cy);
  qaWorldOutputs[id].positionHi.w=1.0;
}
`;
  return { id: 'reliefWorldDomainQa', code, entryPoint: 'qaReliefWorldDomainMain',
    bindGroups: [{ entries: [
      { binding: 0, visibility: 4, buffer: { type: 'read-only-storage', minBindingSize: 32 } },
      { binding: 1, visibility: 4, buffer: { type: 'storage', minBindingSize: 48 } },
      { binding: 2, visibility: 4, buffer: { type: 'uniform', minBindingSize: 128 } },
    ] }], manifest: { qaOnly: true, inputStride: 32, outputStride: 48, frameStride: 128, workgroupSize: [64, 1, 1], frame: f,
      input: 'World ro/rd and closed F32 T interval only; no observed coordinates or radial input',
      operationTreeOnly: true, arbitraryReassociationSupported: false, mappingCertificate: false,
      canRejectRay: false, fieldCertificate: false, portableWgslCertificate: false, performanceAccepted: false } };
}
