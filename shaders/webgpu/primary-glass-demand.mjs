// Same-frame work admission primitives only. No renderer/native admission.
// Caller MUST validate config against actual texture/buffer extents, reset ALL
// demand words to zero, then encode primary completion -> classifier -> finalizer
// -> indirect consumers in separate passes on the SAME view/frame generation.
// Execute the complete classifier/finalizer grids returned by the config helper;
// an undersized dispatch is not a negative certificate. Consumers must bind the
// matching per-tile origin/extent; these modules emit counts, not tile uniforms.
// demand[0] is invalid-status; demand[1+tile] is conservative demand. Indirect
// output is bank-major: three packed u32 per row-major tile per dispatch depth
// (12 bytes, not vec3 array stride). Config and prepared finalizer MUST use the
// SAME ordered depth list; the unchanged 48-byte uniform does not encode it.
// Invalid GPU config writes 0xffffffff triples, NEVER a certified negative;
// this is diagnostic poison, not a supported fallback. Host must reject invalid
// config before submission. Skipping Glass is NOT declared safe for all consumers.

const UNPACK = `fn unpackHitFlags(flags: f32) -> vec4f {
  let f = flags + 0.01;
  return vec4f(
    select(0.0, 1.0, f32(i32(f) % 2) == 1),
    select(0.0, 1.0, f32(i32(f) / 2) % 2 == 1),
    select(0.0, 1.0, f32(i32(f) / 4) % 2 == 1),
    select(0.0, 1.0, f32(i32(f) / 8) % 2 == 1)
  );
}`;

function ownedDispatchDepths(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 8)
    throw TypeError('Primary Glass demand dispatch depths array');
  const depths = [];
  for (let i = 0; i < value.length; i++) {
    if (!Object.hasOwn(value, i)) throw TypeError('Primary Glass demand dispatch depths must be dense');
    const depth = value[i];
    if (!Number.isSafeInteger(depth) || depth < 1 || depth > 64 || depths.includes(depth))
      throw RangeError('Primary Glass demand dispatch depths must be unique integers in 1..64');
    depths.push(depth);
  }
  return Object.freeze(depths);
}

export function createPrimaryGlassDemandConfig({ targetWidth, targetHeight, viewWidth, viewHeight,
  viewOffsetX = 0, viewOffsetY = 0, tileSize = 128, waterEnabled = false, dispatchDepths = [1] }) {
  const depths = ownedDispatchDepths(dispatchDepths);
  if (![targetWidth, targetHeight, viewWidth, viewHeight].every(n => Number.isSafeInteger(n) && n >= 1 && n <= 16384)
    || ![viewOffsetX, viewOffsetY].every(n => Number.isSafeInteger(n) && n >= 0)
    || viewOffsetX + viewWidth > targetWidth || viewOffsetY + viewHeight > targetHeight
    || !Number.isSafeInteger(tileSize) || tileSize < 1 || tileSize > 256 || typeof waterEnabled !== 'boolean')
    throw RangeError('Primary Glass demand config');
  const tilesX = Math.ceil(viewWidth / tileSize), tilesY = Math.ceil(viewHeight / tileSize);
  const tileCount = tilesX * tilesY;
  if (tileCount > 65536) throw RangeError('Primary Glass demand tile budget');
  return Object.freeze({ tilesX, tilesY, tileCount, dispatchDepths: depths, demandBytes: (tileCount + 1) * 4,
    indirectBytes: tileCount * 12 * depths.length, classifierWorkgroups: Object.freeze([Math.ceil(viewWidth / 8), Math.ceil(viewHeight / 8), 1]),
    finalizerWorkgroups: Object.freeze([Math.ceil(tileCount * depths.length / 64), 1, 1]),
    // Owned mutable upload bytes; do not mutate after pairing with the view.
    uniforms: new Uint32Array([viewOffsetX, viewOffsetY, viewWidth, viewHeight,
      tileSize, tilesX, tilesY, Number(waterEnabled), targetWidth, targetHeight, tileCount, 0]) });
}

const COMMON = `
struct PrimaryGlassDemandConfig { view:vec4u, grid:vec4u, limits:vec4u }
@group(0) @binding(0) var<uniform> glassDemandConfig:PrimaryGlassDemandConfig;
@group(0) @binding(3) var<storage,read_write> glassTileDemand:array<atomic<u32>>;
fn glassDemandConfigValid()->bool {
 let c=glassDemandConfig;
 if(any(c.limits.xy<vec2u(1u))||any(c.limits.xy>vec2u(16384u))
   ||any(c.view.zw<vec2u(1u))||any(c.view.zw>vec2u(16384u))
   ||c.grid.x<1u||c.grid.x>256u||c.grid.w>1u||c.limits.w!=0u){return false;}
 if(any(c.view.xy>c.limits.xy)){return false;}
 if(any(c.view.zw>c.limits.xy-c.view.xy)){return false;}
 let tiles=(c.view.zw+vec2u(c.grid.x-1u))/c.grid.x;
 if(any(c.grid.yz!=tiles)||tiles.x*tiles.y>65536u||c.limits.z!=tiles.x*tiles.y){return false;}
 return arrayLength(&glassTileDemand)==c.limits.z+1u;
}
`;

/** source is captured/generated canonical WGSL; functionRange is the shared selector. */
export function createPrimaryGlassDemandClassifierWGSL(source, functionRange) {
  if (typeof source !== 'string' || source.length > 2 * 1024 * 1024 || typeof functionRange !== 'function')
    throw TypeError('Canonical GBuffer source and functionRange required');
  const unpack = functionRange(source, 'unpackHitFlags').text;
  if (unpack !== UNPACK) throw Error('Canonical unpackHitFlags drift');
  return COMMON + '\n' + unpack + `
@group(0) @binding(1) var glassDemandHit0:texture_storage_2d<rgba32float,read>;
@group(0) @binding(2) var glassDemandHit2:texture_storage_2d<rgba16float,read>;
fn glassDemandFinite(value:f32)->bool {return (bitcast<u32>(value)&0x7f800000u)!=0x7f800000u;}
fn glassDemandPixel(depth:f32,packed:f32)->bool {
 // Validate before float-to-integer conversion. Bits16/64 are known metadata;
 // bit32 and higher unknown bits retain work, even on a nominal miss.
 if(!glassDemandFinite(depth)||!glassDemandFinite(packed)){return true;}
 if(packed<0.0||packed>95.0||packed!=floor(packed)){return true;}
 if((u32(packed)&~95u)!=0u){return true;}
 let flags=unpackHitFlags(packed);
 return depth>=0.0&&(flags.z>0.5||(glassDemandConfig.grid.w==1u&&flags.w>0.5));
}
@compute @workgroup_size(8,8)
fn primaryGlassDemandMain(@builtin(global_invocation_id) gid:vec3u) {
 if(!glassDemandConfigValid()||any(textureDimensions(glassDemandHit0)!=glassDemandConfig.limits.xy)
   ||any(textureDimensions(glassDemandHit2)!=glassDemandConfig.limits.xy)) {
   if(all(gid==vec3u(0u))&&arrayLength(&glassTileDemand)>0u){atomicStore(&glassTileDemand[0],1u);} return;
 }
 if(any(gid.xy>=glassDemandConfig.view.zw)){return;}
 let pixel=vec2i(glassDemandConfig.view.xy+gid.xy);
 let depth=textureLoad(glassDemandHit0,pixel).w;
 let packed=textureLoad(glassDemandHit2,pixel).b;
 if(glassDemandPixel(depth,packed)) {
   let tile=gid.xy/glassDemandConfig.grid.x;
   atomicOr(&glassTileDemand[1u+tile.y*glassDemandConfig.grid.y+tile.x],1u);
 }
}
`;
}

// Observation protocol only: word0=2 proves a valid classifier reached its
// first invocation. Keep the rendering-admission classifier byte-identical.
export function createPrimaryTransmissionObservationClassifierWGSL(source, functionRange) {
  const base = createPrimaryGlassDemandClassifierWGSL(source, functionRange);
  const marker = ' if(any(gid.xy>=glassDemandConfig.view.zw)){return;}';
  if (base.split(marker).length !== 2) throw Error('Transmission observation entry changed');
  return base.replace(marker, marker + '\n if(all(gid==vec3u(0u))){atomicStore(&glassTileDemand[0],2u);}');
}

export function createPrimaryGlassDemandFinalizerWGSL({ dispatchDepths = [1] } = {}) {
  const depths = ownedDispatchDepths(dispatchDepths);
  const base = COMMON + `
@group(0) @binding(4) var<storage,read_write> glassTileIndirect:array<u32>;
@compute @workgroup_size(64)
fn primaryGlassDemandFinalizeMain(@builtin(global_invocation_id) gid:vec3u) {
 let index=gid.x;
 if(index>=arrayLength(&glassTileIndirect)/3u){return;}
 var groups=vec3u(0xffffffffu);
 if(glassDemandConfigValid()&&arrayLength(&glassTileIndirect)==glassDemandConfig.limits.z*3u) {
   if(atomicLoad(&glassTileDemand[0])==0u) {
     groups=vec3u(0u);
     if(atomicLoad(&glassTileDemand[1u+index])!=0u) {
       let tile=vec2u(index%glassDemandConfig.grid.y,index/glassDemandConfig.grid.y);
       let extent=min(vec2u(glassDemandConfig.grid.x),glassDemandConfig.view.zw-tile*glassDemandConfig.grid.x);
       groups=vec3u((extent+vec2u(7u))/8u,1u);
     }
   }
 }
 glassTileIndirect[index*3u]=groups.x;
 glassTileIndirect[index*3u+1u]=groups.y;
 glassTileIndirect[index*3u+2u]=groups.z;
}
`;
  // Preserve the already-tested default shader byte-for-byte. Other lists only
  // specialize dispatch ownership/Z; demand classification remains identical.
  if (depths.length === 1 && depths[0] === 1) return base;
  return base
    .replace('@group(0) @binding(4)', `const glassDemandDispatchDepths=array<u32,${depths.length}>(${depths.map(n => n + 'u').join(',')});\n@group(0) @binding(4)`)
    .replace('glassDemandConfig.limits.z*3u)', `glassDemandConfig.limits.z*3u*${depths.length}u)`)
    .replace('groups=vec3u(0u);', 'let tileIndex=index%glassDemandConfig.limits.z;\n     let bankIndex=index/glassDemandConfig.limits.z;\n     groups=vec3u(0u);')
    .replace('glassTileDemand[1u+index]', 'glassTileDemand[1u+tileIndex]')
    .replace('vec2u(index%glassDemandConfig.grid.y,index/glassDemandConfig.grid.y)',
      'vec2u(tileIndex%glassDemandConfig.grid.y,tileIndex/glassDemandConfig.grid.y)')
    .replace('groups=vec3u((extent+vec2u(7u))/8u,1u);',
      'groups=vec3u((extent+vec2u(7u))/8u,glassDemandDispatchDepths[bankIndex]);');
}
