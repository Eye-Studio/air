/** Isolated smooth solar optical-depth candidate. Not an ordinary shader chunk. */
(function () {
  const CONTRACT=Object.freeze({width:256,height:64,format:'r32float',modelBytes:16,
    certificateBytes:32,textureBinding:22,certificateBinding:23,version:1,readyMagic:0x414f4401,sourceSamples:4});
  function createAtmosphereOpticalDepthModelWGSL() {
    return `
const OD_LUT_WIDTH: u32 = ${CONTRACT.width}u;
const OD_LUT_HEIGHT: u32 = ${CONTRACT.height}u;
const OD_LUT_VERSION: u32 = ${CONTRACT.version}u;
const OD_LUT_READY_MAGIC: u32 = ${CONTRACT.readyMagic}u;
struct OdLutModel {
  params: vec4f,
}
struct OdLutCertificate {
  params: vec4f,
  metadata: vec4u,
}

fn odLutHorizon(model: OdLutModel, h: f32) -> f32 {
  let radius = model.params.x;
  return -sqrt(max(h * (2.0 * radius + h), 0.0)) / max(radius + h, 1.0e-20);
}

fn odLutDepth(model: OdLutModel, h: f32, mu: f32) -> f32 {
  let radius = model.params.x;
  let thickness = model.params.y;
  let scaleHeight = model.params.z;
  if (!(radius > 0.0 && thickness > 0.0 && scaleHeight > 0.0)) {
    return 0.0;
  }
  if (!(h >= 0.0 && h <= thickness && mu >= -1.0 && mu <= 1.0)) {
    return 0.0;
  }
  let horizon = odLutHorizon(model, h);
  if (!(mu >= horizon)) {
    return 0.0;
  }
  let sampleCount = clamp(i32(model.params.w), 1, 256);
  let r = radius + h;
  let b = r * mu;
  let c = (thickness - h) * (2.0 * radius + thickness + h);
  let root = sqrt(max(b * b + c, 0.0));
  var rayLength = root - b;
  if (b >= 0.0) {
    rayLength = 0.0;
    if (c > 0.0) { rayLength = c / (root + b); }
  }
  let step = rayLength / f32(sampleCount);
  var depth = 0.0;
  for (var i = 0; i < sampleCount; i = i + 1) {
    let s = (f32(i) + 0.5) * step;
    let sinTheta = sqrt(max(0.0, 1.0 - mu * mu));
    let radiusAtSample = sqrt(max((r + s * mu) * (r + s * mu) + (s * sinTheta) * (s * sinTheta), 0.0));
    let sampleH = (h * (2.0 * radius + h) + s * (2.0 * r * mu + s)) / max(radiusAtSample + radius, 1.0e-20);
    depth = depth + exp(-max(sampleH, 0.0) / scaleHeight) * step;
  }
  return depth;
}

fn odLutCoordinate(model: OdLutModel, h: f32, mu: f32) -> vec3f {
  let radius = model.params.x;
  let thickness = model.params.y;
  let scaleHeight = model.params.z;
  if (!(radius > 0.0 && thickness > 0.0 && scaleHeight > 0.0)) {
    return vec3f(0.0, 0.0, 0.0);
  }
  if (!(h >= 0.0 && h <= thickness && mu >= -1.0 && mu <= 1.0)) {
    return vec3f(0.0, 0.0, 0.0);
  }
  let horizon = odLutHorizon(model, h);
  if (!(mu >= horizon)) {
    return vec3f(0.0, 0.0, 0.0);
  }
  let span = 1.0 - horizon;
  if (!(span > 0.0)) {
    return vec3f(0.0, 0.0, 0.0);
  }
  let u = sqrt(max((mu - horizon) / span, 0.0));
  let v = sqrt(max(h / thickness, 0.0));
  return vec3f(u, v, 1.0);
}

fn odLutQueryFromUv(model: OdLutModel, uv: vec2f) -> vec2f {
  let thickness = model.params.y;
  let h = thickness * uv.y * uv.y;
  let horizon = odLutHorizon(model, h);
  let mu = horizon + (1.0 - horizon) * uv.x * uv.x;
  return vec2f(h, mu);
}
`;
  }

  function createAtmosphereOpticalDepthProducerWGSL() {
    return createAtmosphereOpticalDepthModelWGSL() + `
@group(0) @binding(0) var<uniform> odLutModel: OdLutModel;
@group(0) @binding(1) var odLutOutput: texture_storage_2d<r32float, write>;
@group(0) @binding(2) var<storage, read_write> odLutCertificate: OdLutCertificate;

@compute @workgroup_size(8, 8)
fn odLutMain(@builtin(global_invocation_id) gid: vec3u) {
  let dims = textureDimensions(odLutOutput);
  if (dims.x < 2u || dims.y < 2u) { return; }
  if (gid.x >= dims.x || gid.y >= dims.y) { return; }
  let uv = vec2f(f32(gid.x) / f32(dims.x - 1u), f32(gid.y) / f32(dims.y - 1u));
  let hm = odLutQueryFromUv(odLutModel, uv);
  let depth = odLutDepth(odLutModel, hm.x, hm.y);
  textureStore(odLutOutput, vec2i(gid.xy), vec4f(depth, 0.0, 0.0, 0.0));
  if (gid.x == 0u && gid.y == 0u) {
    odLutCertificate.params = odLutModel.params;
    odLutCertificate.metadata = vec4u(dims, OD_LUT_VERSION, OD_LUT_READY_MAGIC);
  }
}
`;
  }

  function createAtmosphereOpticalDepthConsumerWGSL(source) {
    const ray=window.EngineShaderChunks.webgpuRay,selector=window.EngineWgslModuleSelector;
    if(typeof source!=='string'||source!==ray.createRayAtmosphereWGSL())throw Error('Canonical atmosphere source required');
    if(/\b(?:OdLutModel|OdLutCertificate|odLutReferenceDepth|odLutTexture|odLutData)\b/.test(source))throw Error('Optical depth LUT name collision');
    const solar=selector.functionRange(source,'opticalDepthToSun').text;
    const density=selector.functionRange(source,'atmosphereDensity').text.replace(/\s+/g,'');
    if(density!=='fnatmosphereDensity(pos:vec3f,scaleHeight:f32)->f32{leth=max(heightAboveGravityBody(pos),0.0);returnexp(-h/scaleHeight);}')throw Error('Optical depth LUT density policy changed');
    for(const marker of ['  let stepLen = rayLen / 4.0;',
      '  for (var i = 0; i < 4; i = i + 1) {','    let fi = (f32(i) + 0.5) / 4.0;']){
      if(solar.split(marker).length!==2)throw Error('Optical depth LUT quadrature policy changed');
    }
    const marker='  let range = intersectGravityBodyShellRange(pos, sunDir, atmosphereRadius);';
    if(solar.split(marker).length!==2)throw Error('Optical depth LUT solar policy changed');
    const at=solar.indexOf(marker),prefix=solar.slice(0,at);
    const signature=solar.slice(0,solar.indexOf('{')+1).replace('opticalDepthToSun','odLutReferenceDepth');
    const fallback=signature+'\n'+solar.slice(at);
    const cached=prefix+`  let model = OdLutModel(odLutData.params);
  let dims = textureDimensions(odLutTexture);
  let ready = odLutData.metadata.z == OD_LUT_VERSION && odLutData.metadata.w == OD_LUT_READY_MAGIC
    && all(odLutData.metadata.xy == dims) && all(dims == vec2u(OD_LUT_WIDTH, OD_LUT_HEIGHT))
    && model.params.x == uGravityBodyRadius() && model.params.y == atmosphereRadius - uGravityBodyRadius()
    && model.params.z == scaleHeight && model.params.w == 4.0;
  if (ready) {
    let coordinate = odLutCoordinate(model, heightAboveGravityBody(pos), clamp(dot(up, sunDir), -1.0, 1.0));
    if (coordinate.z > 0.5) { return odLutSample(coordinate.xy); }
  }
  return odLutReferenceDepth(pos, sunDir, atmosphereRadius, scaleHeight);
}`;
    return createAtmosphereOpticalDepthModelWGSL()+`
@group(0) @binding(${CONTRACT.textureBinding}) var odLutTexture: texture_2d<f32>;
@group(0) @binding(${CONTRACT.certificateBinding}) var<uniform> odLutData: OdLutCertificate;
fn odLutSample(uv: vec2f) -> f32 {
  let dims = textureDimensions(odLutTexture);
  let pixel = clamp(uv, vec2f(0.0), vec2f(1.0)) * vec2f(dims - vec2u(1u));
  let cell = min(vec2u(floor(pixel)), dims - vec2u(2u));
  let fraction = clamp(pixel - vec2f(cell), vec2f(0.0), vec2f(1.0));
  let a = textureLoad(odLutTexture, vec2i(cell), 0).x;
  let b = textureLoad(odLutTexture, vec2i(cell + vec2u(1u, 0u)), 0).x;
  let c = textureLoad(odLutTexture, vec2i(cell + vec2u(0u, 1u)), 0).x;
  let d = textureLoad(odLutTexture, vec2i(cell + vec2u(1u, 1u)), 0).x;
  return mix(mix(a, b, fraction.x), mix(c, d, fraction.x), fraction.y);
}
`+fallback+'\n'+source.replace(solar,cached);
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, {
    createAtmosphereOpticalDepthModelWGSL,
    createAtmosphereOpticalDepthProducerWGSL,
    createAtmosphereOpticalDepthConsumerWGSL,
    getAtmosphereOpticalDepthLutContract: () => CONTRACT,
  });
})();
