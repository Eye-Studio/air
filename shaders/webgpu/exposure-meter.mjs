export function createExposureMeterWGSL({rejectBlackTail=false,classifyDarkEmpty=false}={}) {
  if(typeof rejectBlackTail!=='boolean')throw TypeError('Explicit meter black-tail policy required');
  if(typeof classifyDarkEmpty!=='boolean')throw TypeError('Explicit meter dark-empty policy required');
  if(classifyDarkEmpty&&!rejectBlackTail)throw TypeError('Dark-empty classification requires black-tail rejection');
  const source = `
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var<storage, read_write> result: array<vec2f>;
var<workgroup> partial: array<vec2f, 64>;
@compute @workgroup_size(8, 8)
fn meter(@builtin(global_invocation_id) id: vec3u,
         @builtin(local_invocation_index) local: u32,
         @builtin(workgroup_id) group: vec3u) {
  let dimensions = textureDimensions(source);
  let uv = (vec2f(id.xy) + vec2f(0.5)) / 16.0;
  let pixel = min(vec2u(uv * vec2f(dimensions)), dimensions - vec2u(1));
  let color = textureLoad(source, vec2i(pixel), 0).rgb;
  let luma = dot(color, vec3f(0.2126, 0.7152, 0.0722));
  var value = vec2f(0.0);
  if (luma >= 0.0 && luma <= 1.0e20) {
    value = vec2f(log(clamp(luma, 0.0001, 64.0)), 1.0);
  }
  partial[local] = value;
  workgroupBarrier();
  for (var stride = 32u; stride > 0u; stride = stride / 2u) {
    if (local < stride) { partial[local] += partial[local + stride]; }
    workgroupBarrier();
  }
  if (local == 0u) { result[group.y * 2u + group.x] = partial[0]; }
}`;
  if(!rejectBlackTail)return source;
  const protectedSource=source.replace('var<workgroup> partial: array<vec2f, 64>;',
    'var<workgroup> partial: array<vec2f, 64>;\nvar<workgroup> peaks: array<f32, 64>;')
    .replace('  var value = vec2f(0.0);\n  if (luma >= 0.0 && luma <= 1.0e20) {',`  let valid = luma >= 0.0 && luma <= 1.0e20;
  peaks[local] = select(0.0, luma, valid);
  workgroupBarrier();
  for (var stride = 32u; stride > 0u; stride = stride / 2u) {
    if (local < stride) { peaks[local] = max(peaks[local], peaks[local + stride]); }
    workgroupBarrier();
  }
  // Reject the local black tail, not dark-but-uniformly-lit night scenes.
  let blackLevel = max(1.0e-8, peaks[0] * 0.01);
  var value = vec2f(0.0);
  if (valid && luma >= blackLevel) {`);
  if(!classifyDarkEmpty)return protectedSource;
  return protectedSource.replace('    value = vec2f(log(clamp(luma, 0.0001, 64.0)), 1.0);\n  }',
    `    value = vec2f(log(clamp(luma, 0.0001, 64.0)), 1.0);
  } else if (valid && peaks[0] < 1.0e-8) {
    // Only wholly dark groups emit markers; mixed groups retain black rejection.
    value = vec2f(-1.0, 0.0);
  }`);
}

export function decodeExposureMeter(values,{classifyDarkEmpty=false}={}) {
  if(typeof classifyDarkEmpty!=='boolean')throw TypeError('Explicit meter dark-empty policy required');
  if (!(values instanceof Float32Array) || values.length !== 8) throw RangeError('Exposure meter reduction');
  let sum = 0, count = 0, darkSamples = 0;
  for (let i = 0; i < 8; i += 2) {
    if (!Number.isFinite(values[i]) || !Number.isInteger(values[i + 1])
      || values[i + 1] < 0 || values[i + 1] > 64
      || values[i] < -590 || values[i] > 267) throw RangeError('Exposure meter reduction');
    if(classifyDarkEmpty&&values[i+1]===0) {
      const marker=values[i];
      if(marker!==0) {
        if(!Number.isInteger(marker)||marker < -64||marker > -1)throw RangeError('Exposure meter dark-empty marker');
        darkSamples-=marker;
      }
      continue;
    }
    sum += values[i]; count += values[i + 1];
  }
  if(classifyDarkEmpty) {
    if(count)return Object.freeze({luminance:Math.exp(sum/count),samples:count,darkSamples,darkEmpty:false});
    if(darkSamples===256)return Object.freeze({luminance:1e-4,samples:0,darkSamples,darkEmpty:true});
    return null;
  }
  return count ? Object.freeze({ luminance: Math.exp(sum / count), samples: count }) : null;
}
