import { createTiledAperturePrimary } from './aperture-primary-tile.mjs';
import { createPixelApertureDirect } from './aperture-pixel-transport.mjs';
import { createLensStateSpecular } from './aperture-lens-specular.mjs';
import { createLensStateGlossy } from './aperture-lens-glossy.mjs';
import { withRayPrimaryGBuffer } from './ray-primary-gbuffer.mjs';

/** Dry Lab HDR chain only. Unsupported effects must not silently disappear. */
export function createApertureTransportGraph({ h, params, features } = {}) {
  if (params?.worldGeometry !== false || params?.primaryWater !== false || params?.cloudTransport !== false
      || params?.primarySkyDeferred !== false || typeof params?.lineLighting !== 'boolean')
    throw Error('Optical transport graph currently qualifies only the explicit dry Lab profile');
  if (!features || Object.keys(features).sort().join(',') !== 'glossy,reflections'
      || typeof features.reflections !== 'boolean' || typeof features.glossy !== 'boolean')
    throw Error('Explicit reflections/glossy feature policy required');
  h = withRayPrimaryGBuffer(h);
  const primary = createTiledAperturePrimary({ h, params });
  const range = h.window.EngineDirectTransportBuilder.functionRange;
  const quantizer = range(primary, 'apertureQuantizedStateLens').text;
  // A sharp center image supplies untouched alpha/meter/metadata. The sampled
  // stages consume the published zero lens just as they consume any other lens.
  const centerPrimary = primary.replace(quantizer, 'fn apertureQuantizedStateLens(lens: vec2f) -> vec2f { return vec2f(0.0); }');
  const direct = createPixelApertureDirect({ h, graph: h.manifest.buildDirectTransportWGSL(h.ray, params) });
  const roles = [{ id: 'direct', entryPoint: 'directMain', graph: direct, io: 'direct', output: 'lit' }];
  if (features.reflections) {
    roles.push({ id: 'specular', entryPoint: 'specularMain', io: 'specular', output: 'temp',
      graph: createLensStateSpecular({ h, graph: h.manifest.buildSpecularTransportWGSL(h.ray, params), params }) });
    if (features.glossy) roles.push({ id: 'glossy', entryPoint: 'glossyMain', io: 'glossy', output: 'scratch',
      graph: createLensStateGlossy({ h, graph: h.manifest.buildGlossyTransportWGSL(h.ray, params), params }) });
  }
  const pack = range(h.ray.createRayProGBufferCommonWGSL(), 'packAtmosphereDistance').text;
  const base = `
@group(1) @binding(0) var baseHit: texture_storage_2d<rgba32float,read>;
@group(1) @binding(4) var baseLit: texture_storage_2d<rgba16float,read>;
@group(1) @binding(8) var baseHdr: texture_storage_2d<rgba16float,write>;
@group(2) @binding(0) var<uniform> baseTile:vec4u;
@group(3) @binding(1) var baseDemand:texture_2d<u32>;
${pack}
@compute @workgroup_size(8,8)
fn apertureBaseHdrMain(@builtin(global_invocation_id) gid:vec3u) {
  if(gid.z!=0u||any(gid.xy>=baseTile.zw)){return;}
  let dims=textureDimensions(baseHit);
  if(any(baseTile.xy>dims)||any(baseTile.zw>dims-baseTile.xy)){return;}
  if(any(textureDimensions(baseDemand)!=(dims+7u)/8u)){return;}
  let pixel=vec2i(baseTile.xy+gid.xy);
  if((textureLoad(baseDemand,pixel/8,0).r&1u)==0u){return;}
  textureStore(baseHdr,pixel,vec4f(textureLoad(baseLit,pixel).rgb,packAtmosphereDistance(textureLoad(baseHit,pixel).w)));
}`;
  return { primary, centerPrimary, roles, base: features.reflections ? null : base,
    output: roles.at(-1).output === 'lit' ? 'scratch' : roles.at(-1).output,
    features: { ...features }, scope: 'dry-lab-hdr', ordinaryAccepted: false };
}
