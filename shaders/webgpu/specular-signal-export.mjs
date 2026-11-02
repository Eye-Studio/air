/** Export the actual dry compact transport's shaded leaf, before primary water
 * attenuation/Fresnel/mixing. This does not certify neighbouring secondary rays. */
export function createSpecularSignalExport(manifest) {
  if (manifest?.primaryWater !== false || manifest.recordType !== 'SpecularCompactPixel'
      || manifest.bytesPerPixel !== 384 || !manifest.tileABI)
    throw TypeError('Dry tiled compact Specular ABI required');
  const member = (layout, name, type, bytes) => {
    const value = manifest.layouts?.[layout]?.members?.find(m => m.name === name);
    if (!value || value.type !== type || !Number.isSafeInteger(value.offset)
        || value.offset < 0 || value.offset % 4 || value.size !== bytes)
      throw TypeError(`Specular signal ABI changed: ${layout}.${name}`);
    return value.offset;
  };
  const specular = member('SpecularCompactPixel', 'isSpecular', 'f32', 4);
  const base = member('SpecularCompactPixel', 'base', 'SpecularStageBase', 192);
  const leaf = member('SpecularCompactPixel', 'leaf', 'SpecularContinuationLeaf', 176);
  const apply = base + member('SpecularStageBase', 'applyReflection', 'f32', 4);
  const color = leaf + member('SpecularContinuationLeaf', 'color', 'vec3f', 12);
  const hit = base + member('SpecularStageBase', 'primaryHit', 'Hit', 96);
  const hitOffsets = Object.fromEntries(['roughness','sphereId','emission','isCharacter','isGravityBody','isRing','isWater']
    .map(name => [name, hit + member('Hit', name, 'f32', 4)]));
  for (const [offset, size] of [[specular, 4], [apply, 4], [color, 12],...Object.values(hitOffsets).map(offset=>[offset,4])])
    if (offset + size > manifest.bytesPerPixel) throw TypeError('Specular signal field outside record');
  const abi = Object.freeze({ recordBytes: 384, uniformBytes: 32,
    specularOffset: specular, applyOffset: apply, colorOffset: color, hitOffsets:Object.freeze(hitOffsets),
    entryPoint: 'exportSpecularSignal', workgroupSize: Object.freeze([8, 8, 1]) });
  return Object.freeze({ abi, code: `
struct ExportParams { tile:vec4u, view:vec4u, }
@group(0) @binding(0) var<storage,read> records:array<u32>;
@group(0) @binding(1) var<uniform> params:ExportParams;
@group(0) @binding(2) var signal:texture_storage_2d<rgba32float,write>;
@group(0) @binding(3) var completion:texture_storage_2d<r32uint,write>;
@group(0) @binding(4) var guide:texture_storage_2d<rgba32float,write>;
@compute @workgroup_size(8,8)
fn exportSpecularSignal(@builtin(global_invocation_id) gid:vec3u) {
  if(params.view.z == 0u || params.view.w != 0u || any(params.view.xy == vec2u(0u))
    || any(params.view.xy > vec2u(65535u)) || any(params.tile > vec4u(65535u))
    || any(params.tile.zw == vec2u(0u)) || any(params.tile.xy+params.tile.zw > params.view.xy)) { return; }
  if(any(gid.xy >= params.tile.zw)) { return; }
  let local=params.tile.xy+gid.xy;
  if(any(local%2u != vec2u(0u))) { return; }
  let output=local/2u;
  if(any(output >= textureDimensions(signal)) || any(output >= textureDimensions(completion))
    || any(output >= textureDimensions(guide))) { return; }
  let pixel=vec2i(output);
  textureStore(signal,pixel,vec4f(0,0,0,-1));
  textureStore(completion,pixel,vec4u(0));
  textureStore(guide,pixel,vec4f(-1));
  let record=gid.y*params.tile.z+gid.x;
  // Divide before multiplication, so malformed large tiles cannot wrap the index.
  if(record >= arrayLength(&records)/96u) { return; }
  let offset=record*96u;
  let isSpecular=bitcast<f32>(records[offset+${specular / 4}u]);
  let apply=bitcast<f32>(records[offset+${apply / 4}u]);
  if(!(abs(isSpecular)<1e20) || !(abs(apply)<1e20)) { return; }
  var radiance=vec3f(0);
  if(isSpecular > 0.5 && apply > 0.5) {
    radiance=vec3f(bitcast<f32>(records[offset+${color / 4}u]),
      bitcast<f32>(records[offset+${color / 4 + 1}u]),bitcast<f32>(records[offset+${color / 4 + 2}u]));
    if(!all(abs(radiance)<vec3f(1e20))) { return; }
    let classification=vec4f(${['roughness','sphereId','emission'].map(name=>`bitcast<f32>(records[offset+${hitOffsets[name]/4}u])`).join(',')},
      ${['isCharacter','isGravityBody','isRing','isWater'].map((name,i)=>`${2**i}.0*bitcast<f32>(records[offset+${hitOffsets[name]/4}u])`).join('+')});
    if(!all(abs(classification)<vec4f(1e20))) { return; }
    textureStore(guide,pixel,classification);
  }
  textureStore(signal,pixel,vec4f(radiance,1));
  textureStore(completion,pixel,vec4u(params.view.z,0,0,0));
}
` });
}

/** Full-quality bridge: preserve native repair radiance and own-pixel mixing.
 * The original coarse-only factory and its shader bytes remain unchanged. */
export function createSpecularNativeExport(manifest) {
  const coarse = createSpecularSignalExport(manifest);
  const field = (layout, name, type, size) => {
    const m = manifest.layouts?.[layout]?.members?.find(m => m.name === name);
    if (!m || m.type !== type || m.size !== size || !Number.isSafeInteger(m.offset) || m.offset < 0 || m.offset % 4)
      throw TypeError(`Native signal ABI changed: ${layout}.${name}`);
    return m.offset;
  };
  const base = field('SpecularCompactPixel','base','SpecularStageBase',192);
  const hit = base + field('SpecularStageBase','primaryHit','Hit',96);
  const offsets = {
    normal:hit+field('Hit','normal','vec3f',12),distance:hit+field('Hit','t','f32',4),
    color:hit+field('Hit','color','vec3f',12),reflectivity:hit+field('Hit','reflectivity','f32',4),
    baseColor:base+field('SpecularStageBase','baseColor','vec3f',12),
    mix:base+field('SpecularStageBase','mixFactor','f32',4),
    fade:base+field('SpecularStageBase','reflectionFade','f32',4),
  };
  for(const [name,offset] of Object.entries(offsets))
    if(offset+(['normal','color','baseColor'].includes(name)?12:4)>384)throw TypeError('Native field outside record');
  const load=offset=>`bitcast<f32>(records[offset+${offset/4}u])`;
  const vector=offset=>`vec3f(${[0,4,8].map(n=>load(offset+n)).join(',')})`;
  const classFlags=['isCharacter','isGravityBody','isRing','isWater']
    .map((name,i)=>`${2**i}.0*${load(coarse.abi.hitOffsets[name])}`).join('+');
  const classification=`vec4f(${['roughness','sphereId','emission'].map(name=>load(coarse.abi.hitOffsets[name])).join(',')},${classFlags})`;
  return Object.freeze({abi:Object.freeze({...coarse.abi,nativeOffsets:Object.freeze(offsets),storageTextureCount:8}),
    code:coarse.code.slice(0,coarse.code.indexOf('@compute'))+`
@group(0) @binding(5) var nativeSignal:texture_storage_2d<rgba32float,write>;
@group(0) @binding(6) var ownBaseWeight:texture_storage_2d<rgba32float,write>;
@group(0) @binding(7) var primaryHit:texture_storage_2d<rgba32float,write>;
@group(0) @binding(8) var primaryColor:texture_storage_2d<rgba32float,write>;
@group(0) @binding(9) var primaryMaterial:texture_storage_2d<rgba32float,write>;
@compute @workgroup_size(8,8)
fn exportSpecularSignal(@builtin(global_invocation_id) gid:vec3u) {
  if(params.view.z == 0u || params.view.w != 0u || any(params.view.xy == vec2u(0u))
    || any(params.view.xy > vec2u(65535u)) || any(params.tile > vec4u(65535u))
    || any(params.tile.zw == vec2u(0u)) || any(params.tile.xy+params.tile.zw > params.view.xy)) { return; }
  if(any(gid.xy >= params.tile.zw)) { return; }
  let local=params.tile.xy+gid.xy;
  if(any(local >= textureDimensions(nativeSignal)) || any(local >= textureDimensions(ownBaseWeight))
    || any(local >= textureDimensions(primaryHit)) || any(local >= textureDimensions(primaryColor))
    || any(local >= textureDimensions(primaryMaterial))) { return; }
  let full=vec2i(local);
  textureStore(nativeSignal,full,vec4f(0,0,0,-1));
  // Finite out-of-range sentinel: WGSL creation-time NaN constants are invalid.
  textureStore(ownBaseWeight,full,vec4f(0,0,0,2));
  textureStore(primaryHit,full,vec4f(0,0,0,-1));
  textureStore(primaryColor,full,vec4f(0));textureStore(primaryMaterial,full,vec4f(0));
  let anchor=all(local%2u == vec2u(0u));
  let pixel=vec2i(local/2u);
  if(anchor) {
    if(any(local/2u >= textureDimensions(signal)) || any(local/2u >= textureDimensions(completion))
      || any(local/2u >= textureDimensions(guide))) { return; }
    textureStore(signal,pixel,vec4f(0,0,0,-1));textureStore(completion,pixel,vec4u(0));
    textureStore(guide,pixel,vec4f(-1));
  }
  let record=gid.y*params.tile.z+gid.x;
  if(record >= arrayLength(&records)/96u) { return; }
  let offset=record*96u;
  let isSpecular=${load(coarse.abi.specularOffset)};let apply=${load(coarse.abi.applyOffset)};
  if(!(abs(isSpecular)<1e20) || !(abs(apply)<1e20)) { return; }
  var radiance=vec3f(0);var baseWeight=vec4f(0,0,0,-1);var sampleGuide=vec4f(-1);
  let hitData=vec4f(${vector(offsets.normal)},${load(offsets.distance)});
  let colorData=vec4f(${vector(offsets.color)},${load(offsets.reflectivity)});
  let c=${classification};
  let materialData=vec4f(c.x,c.z,c.w,c.y);
  if(!all(abs(hitData)<vec4f(1e20)) || !all(abs(colorData)<vec4f(1e20)) || !all(abs(materialData)<vec4f(1e20))) { return; }
  if(isSpecular > 0.5 && apply > 0.5) {
    radiance=${vector(coarse.abi.colorOffset)};
    baseWeight=vec4f(${vector(offsets.baseColor)},${load(offsets.mix)}*0.9*${load(offsets.fade)});
    if(!all(abs(radiance)<vec3f(1e20)) || !all(abs(baseWeight)<vec4f(1e20))
      || baseWeight.a < 0.0 || baseWeight.a > 1.0) { return; }
    sampleGuide=c;
  }
  textureStore(nativeSignal,full,vec4f(radiance,1));textureStore(ownBaseWeight,full,baseWeight);
  textureStore(primaryHit,full,hitData);textureStore(primaryColor,full,colorData);
  textureStore(primaryMaterial,full,materialData);
  if(anchor) { textureStore(signal,pixel,vec4f(radiance,1));textureStore(guide,pixel,sampleGuide);
    textureStore(completion,pixel,vec4u(params.view.z,0,0,0)); }
}
`});
}

export function packSpecularSignalExport({ tile, viewSize, nonce } = {}) {
  const valid = (a, length, minimum) => Array.isArray(a) && a.length === length
    && Array.from(a).every(n => Number.isSafeInteger(n) && n >= minimum && n <= 65535);
  if (!valid(tile, 4, 0) || tile[2] < 1 || tile[3] < 1 || !valid(viewSize, 2, 1)
      || tile[0] + tile[2] > viewSize[0] || tile[1] + tile[3] > viewSize[1]
      || !Number.isSafeInteger(nonce) || nonce < 1 || nonce > 0xffffffff)
    throw RangeError('Bounded local tile/view and nonzero signal nonce required');
  const bytes = new Uint8Array(32), view = new DataView(bytes.buffer);
  [...tile, ...viewSize, nonce, 0].forEach((value, i) => view.setUint32(i * 4, value, true));
  return bytes;
}
