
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

fn unpackHitFlags(flags: f32) -> vec4f {
  let f = flags + 0.01;
  return vec4f(
    select(0.0, 1.0, f32(i32(f) % 2) == 1),
    select(0.0, 1.0, f32(i32(f) / 2) % 2 == 1),
    select(0.0, 1.0, f32(i32(f) / 4) % 2 == 1),
    select(0.0, 1.0, f32(i32(f) / 8) % 2 == 1)
  );
}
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
