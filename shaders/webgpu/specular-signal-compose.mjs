/** Explicit dry-only bridge/reference path; not installed in the game graph. */
export function createSpecularSignalCompose({ primaryWater, validationReference = false } = {}) {
  if (primaryWater !== false || typeof validationReference !== 'boolean')
    throw TypeError('Explicit primaryWater=false and boolean validationReference required');
  const abi = Object.freeze({
    uniformBytes: 16,
    entryPoint: 'composeSpecularSignal',
    workgroupSize: Object.freeze([8, 8, 1]),
    outputFormats: Object.freeze({ composed: 'rgba16float', status: 'r32uint',
      ...(validationReference ? { reference: 'rgba16float' } : {}) }),
    validationReference,
  });
  return Object.freeze({ abi, code: `
struct ComposeParams { view:vec4u, }
@group(0) @binding(0) var<uniform> params:ComposeParams;
@group(0) @binding(1) var reconstructed:texture_2d<f32>;
@group(0) @binding(2) var repair:texture_2d<u32>;
@group(0) @binding(3) var nativeSignal:texture_2d<f32>;
@group(0) @binding(4) var baseSignal:texture_2d<f32>;
@group(0) @binding(5) var canonical:texture_2d<f32>;
@group(0) @binding(6) var composed:texture_storage_2d<rgba16float,write>;
@group(0) @binding(7) var status:texture_storage_2d<r32uint,write>;
${validationReference ? '@group(0) @binding(8) var reference:texture_storage_2d<rgba16float,write>;' : ''}
fn finite4(value:vec4f) -> bool {
  return all((bitcast<vec4u>(value) & vec4u(0x7f800000u)) != vec4u(0x7f800000u));
}
@compute @workgroup_size(8,8)
fn composeSpecularSignal(@builtin(global_invocation_id) gid:vec3u) {
  if(gid.z != 0u || any(params.view > vec4u(65535u))
    || any(params.view.zw == vec2u(0u))
    || any(params.view.xy+params.view.zw > vec2u(65535u))
    || any(gid.xy >= params.view.zw)) { return; }
  let local=gid.xy;
  let pixel=vec2i(local);
  let scene=params.view.xy+local;
  let canWriteColor=all(local < textureDimensions(composed));
  let canWriteStatus=all(local < textureDimensions(status));
  ${validationReference ? 'let canWriteReference=all(local < textureDimensions(reference));' : ''}
  let hasCanonical=all(scene < textureDimensions(canonical,0));
  var original=vec4f(0);
  if(hasCanonical) { original=textureLoad(canonical,vec2i(scene),0); }
  ${validationReference ? 'if(canWriteReference) { textureStore(reference,pixel,original); }' : ''}
  var result=original;
  var state=3u;
  // Never load an unselected signal, or let a bad reconstruction select native.
  if(canWriteColor && canWriteStatus && hasCanonical && finite4(original)
    ${validationReference ? '&& canWriteReference' : ''}
    && all(local < textureDimensions(baseSignal,0))) {
    let base=textureLoad(baseSignal,pixel,0);
    if(finite4(base)) {
      if(base.a < 0.0) {
        state=0u;
      } else if(base.a <= 1.0 && all(local < textureDimensions(repair,0))) {
        let mask=textureLoad(repair,pixel,0).x;
        var radiance=vec4f(0);
        var selected=0u;
        if(mask == 0u && all(local < textureDimensions(reconstructed,0))) {
          radiance=textureLoad(reconstructed,pixel,0);
          selected=1u;
        } else if(mask == 1u && all(local < textureDimensions(nativeSignal,0))) {
          radiance=textureLoad(nativeSignal,pixel,0);
          selected=2u;
        }
        if(selected != 0u && radiance.a == 1.0 && finite4(radiance)) {
          // Canonical alpha is packed atmosphere distance, not opacity.
          let mixed=vec4f(mix(base.rgb,radiance.rgb,base.a),original.a);
          if(finite4(mixed) && all(abs(mixed.rgb) <= vec3f(65504.0))) {
            result=mixed;
            state=selected;
          }
        }
      }
    }
  }
  if(canWriteColor) { textureStore(composed,pixel,result); }
  if(canWriteStatus) { textureStore(status,pixel,vec4u(state,0,0,0)); }
}
` });
}

export function packSpecularSignalCompose({ origin, size } = {}) {
  const pair = (value, minimum) => Array.isArray(value) && value.length === 2
    && Array.from(value).every(n => Number.isSafeInteger(n) && n >= minimum && n <= 65535);
  if (!pair(origin, 0) || !pair(size, 1) || origin.some((n, i) => n + size[i] > 65535))
    throw RangeError('Bounded integer view origin and positive size required');
  const bytes = new Uint8Array(16);
  const view = new DataView(bytes.buffer);
  [...origin, ...size].forEach((value, i) => view.setUint32(i * 4, value, true));
  return bytes;
}
