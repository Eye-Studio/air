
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

const glassDemandDispatchDepths=array<u32,3>(1u,3u,12u);
@group(0) @binding(4) var<storage,read_write> glassTileIndirect:array<u32>;
@compute @workgroup_size(64)
fn primaryGlassDemandFinalizeMain(@builtin(global_invocation_id) gid:vec3u) {
 let index=gid.x;
 if(index>=arrayLength(&glassTileIndirect)/3u){return;}
 var groups=vec3u(0xffffffffu);
 if(glassDemandConfigValid()&&arrayLength(&glassTileIndirect)==glassDemandConfig.limits.z*3u*3u) {
   if(atomicLoad(&glassTileDemand[0])==0u) {
     let tileIndex=index%glassDemandConfig.limits.z;
     let bankIndex=index/glassDemandConfig.limits.z;
     groups=vec3u(0u);
     if(atomicLoad(&glassTileDemand[1u+tileIndex])!=0u) {
       let tile=vec2u(tileIndex%glassDemandConfig.grid.y,tileIndex/glassDemandConfig.grid.y);
       let extent=min(vec2u(glassDemandConfig.grid.x),glassDemandConfig.view.zw-tile*glassDemandConfig.grid.x);
       groups=vec3u((extent+vec2u(7u))/8u,glassDemandDispatchDepths[bankIndex]);
     }
   }
 }
 glassTileIndirect[index*3u]=groups.x;
 glassTileIndirect[index*3u+1u]=groups.y;
 glassTileIndirect[index*3u+2u]=groups.z;
}
