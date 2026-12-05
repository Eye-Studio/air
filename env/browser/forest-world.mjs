import {createForestScene} from '../../engine/game/forest-scene.mjs';
import {createStaticWorldLayer,FOREST_TILE_SUN_CASTER_HOST_BOUNDARY} from '../../engine/render/static-world-layer.mjs';
import {buildMeshClusters} from '../../engine/render/mesh-clusters.mjs';
import {buildForestLodHierarchy,FOREST_LOD_ENABLED_DEFAULT,FOREST_LOD_HOST_MAX_RANGES,FOREST_LOD_QA_VARIANTS,FOREST_LOD_VOXEL_CELL_METERS,forestLodShadowMeshes,isForestLodEnabled,resolveForestLodQa} from '../../engine/render/forest-lod.mjs';
import {buildForestVoxelBrickAtlas} from '../../engine/render/forest-voxel-bricks.mjs';
import {buildForestAggregateProxyAtlas} from '../../engine/render/forest-aggregate-proxy.mjs';
import {
  FOREST_TILE_LOD_ENABLED_DEFAULT,
  FOREST_TILE_LOD_HOST_MAX_RANGES,
  FOREST_TILE_LOD_MAX_TILES,
  FOREST_TILE_COMMAND_PLAN_AUTHORED_FULL,
  createForestTileGridPlacements,
  createForestTileSharedGeometry,
  isForestTileLodEnabled,
  resolveForestTileCommandPlan,
} from '../../engine/render/forest-tile-lod.mjs';

const FOREST_TILE_QA_SCALES=Object.freeze([1,4,16]);

function tilePitchMeters(trees){
  let minE=Infinity,maxE=-Infinity,minN=Infinity,maxN=-Infinity;
  for(const tree of trees){
    minE=Math.min(minE,tree.east-tree.radius);
    maxE=Math.max(maxE,tree.east+tree.radius);
    minN=Math.min(minN,tree.north-tree.radius);
    maxN=Math.max(maxN,tree.north+tree.radius);
  }
  const span=Math.max(maxE-minE,maxN-minN);
  if(!(span>0)||!Number.isFinite(span))throw Error('Finite source tile extent required');
  return Math.ceil(span+1);
}

/** Mesh-local [east, up, -north] offsets for every tile placement (immutable caster list). */
function forestTileCasterLocalOffsets(tiles){
  if(!Array.isArray(tiles)||tiles.length<1||tiles.length>FOREST_TILE_LOD_MAX_TILES)
    throw RangeError('Forest tile Sun casters admit 1..16 placements');
  const offsets=new Float32Array(tiles.length*3);
  for(let i=0;i<tiles.length;i++){
    const anchor=tiles[i]?.anchor;
    const east=anchor?.east,north=anchor?.north,up=anchor?.up??0;
    if(![east,north,up].every(Number.isFinite))
      throw RangeError('Finite F64 forest tile caster anchors required');
    offsets[i*3]=east;
    offsets[i*3+1]=up;
    offsets[i*3+2]=-north;
  }
  return offsets;
}

/** Union tree AABB over translated local offsets; ground stays at the original anchor. */
function unionForestTileTreeBounds(treeBounds,offsets){
  const min=treeBounds?.min,max=treeBounds?.max;
  if(!min||!max||min.length!==3||max.length!==3
    ||![...min,...max].every(Number.isFinite)||offsets.length%3)
    throw RangeError('Finite tree bounds and packed local offsets required');
  const outMin=[Infinity,Infinity,Infinity],outMax=[-Infinity,-Infinity,-Infinity];
  for(let i=0;i<offsets.length;i+=3){
    const o=[offsets[i],offsets[i+1],offsets[i+2]];
    for(let c=0;c<3;c++){
      outMin[c]=Math.min(outMin[c],min[c]+o[c]);
      outMax[c]=Math.max(outMax[c],max[c]+o[c]);
    }
  }
  return {min:outMin,max:outMax};
}

function meshUploadBytes(mesh){
  let bytes=0;
  for(const key of ['positions','normals','uvs','indices']){
    const arr=mesh?.[key];
    if(arr?.byteLength)bytes+=arr.byteLength;
  }
  return bytes;
}

/**
 * Loopback-only Forest multi-tile QA selector (default OFF).
 * Wires createScene(includeLodRepresentations)+createWorld({forestLod,forestTileLod}).
 * Canonical callers omit forestTiles / forestTileLod. App URL wiring is opt-in via
 * EngineForest.resolveTileLodQa; this module does not change default createWorld.
 */
export function resolveForestTileLodQa({hostname,search}={}){
  const loopback=hostname==='localhost'||hostname==='127.0.0.1'||hostname==='[::1]';
  const params=new URLSearchParams(search??'');
  const off=Object.freeze({
    enabled:false,variant:'off',tileCount:0,
    includeLodRepresentations:false,forestLod:null,forestTileLod:null,
  });
  if(!loopback||params.getAll('forestTiles').length!==1)return off;
  const tileCount=Number(params.get('forestTiles'));
  if(!FOREST_TILE_QA_SCALES.includes(tileCount))return off;
  const tilePlanKeys=params.getAll('forestTilePlan');
  if(tilePlanKeys.length>1)return off;
  const commandPlan=resolveForestTileCommandPlan(tilePlanKeys.length===1?tilePlanKeys[0]:'adaptive');
  if(commandPlan==null)return off;
  if(commandPlan===FOREST_TILE_COMMAND_PLAN_AUTHORED_FULL&&tileCount!==16)return off;
  const lodQa=resolveForestLodQa({hostname,search});
  const forestLod=lodQa.enabled
    ?lodQa.forestLod
    :Object.freeze({...FOREST_LOD_QA_VARIANTS.default});
  const litAcceptance=tileCount===1;
  const forestTileLod=Object.freeze({
    enabled:true,
    tileCount,
    pitchMeters:null,
    maxRanges:FOREST_TILE_LOD_HOST_MAX_RANGES,
    conservativeViewAdmission:params.getAll('forestTileCull').length===1&&params.get('forestTileCull')==='1',
    nearCasterAdmission:params.getAll('forestNearCasterAdmit').length===1&&params.get('forestNearCasterAdmit')==='1',
    commandPlan,
    litAcceptance,
    sunCasterContract:Object.freeze({
      litAcceptance,
      hostBoundary:FOREST_TILE_SUN_CASTER_HOST_BOUNDARY,
      mode:litAcceptance?'single-anchor-matches-one-tile':'opt-in-translated-instances',
      reason:litAcceptance?null:
        'Opt-in prepareStaticSunShadows casterInstances batch full-tree offsets; far union covers tiles, ground stays original. Optional forestNearCasterAdmit=1 enables near-map light-XY caster admission only. Lit acceptance withheld pending visual gates.',
    }),
  });
  return Object.freeze({
    enabled:true,
    variant:`tiles-${tileCount}`,
    tileCount,
    includeLodRepresentations:true,
    forestLod,
    forestTileLod,
  });
}

export async function createForestWorld({rhi,forest,math,signal,forestLod=null,forestTileLod=null}={}){
  signal.throwIfAborted();
  const geometry=structuredClone(forest.mesh),clusters=buildMeshClusters(geometry);
  if(FOREST_LOD_ENABLED_DEFAULT!==false)throw Error('Forest hierarchical LOD must remain OFF by default');
  if(FOREST_TILE_LOD_ENABLED_DEFAULT!==false)throw Error('Forest tile LOD must remain OFF by default');
  const tileEnabled=isForestTileLodEnabled(forestTileLod);
  // Explicit opt-in only; production callers omit forestLod so hierarchy/simplified/voxel/aggregate stay unallocated.
  const lodEnabled=isForestLodEnabled(forestLod)||tileEnabled;
  let hierarchy=null,voxelAtlas=null,aggregateAtlas=null;
  if(lodEnabled){
    if(!Array.isArray(forest.trees)||!forest.trees.length||!forest.simplified?.indices?.length)
      throw Error('Forest LOD enable requires authored simplified representations');
    const trees=structuredClone(forest.trees);
    hierarchy=buildForestLodHierarchy({trees,mesh:geometry,
      grassRange:forest.grassRange?{...forest.grassRange}:undefined});
    // Fixed 2 m SAT cell by default; oversized nodes decline rather than enlarge/coarsen the atlas.
    voxelAtlas=buildForestVoxelBrickAtlas(hierarchy,{trees,mesh:geometry,
      cellSizeMeters:forestLod?.voxelCellSizeMeters??FOREST_LOD_VOXEL_CELL_METERS,
      maxCells:forestLod?.voxelMaxCells,maxTriangles:forestLod?.voxelMaxTriangles,
      maxAtlasTriangles:forestLod?.voxelMaxAtlasTriangles});
    // Aggregate atlas is opt-in with LOD; voxel residency remains eager — no memory-savings claim.
    aggregateAtlas=buildForestAggregateProxyAtlas(hierarchy,{trees,
      chunkMeters:forestLod?.aggregateChunkMeters,maxChunks:forestLod?.aggregateMaxChunks,
      maxTriangles:forestLod?.aggregateMaxTriangles,maxAtlasTriangles:forestLod?.aggregateMaxAtlasTriangles,
      materials:geometry.materials,frontFace:geometry.frontFace});
  }
  const mesh=await rhi.uploadRigidMesh(geometry,{colorURL:forest.textureURL,repeatTexture:true});signal.throwIfAborted();
  let simplifiedHandle=null,voxelHandle=null,aggregateHandle=null;
  if(lodEnabled&&forest.simplified?.indices?.length){
    const simplifiedMesh={
      positions:geometry.positions,normals:geometry.normals,uvs:geometry.uvs,
      indices:Uint32Array.from(forest.simplified.indices),
      groups:[{start:0,count:forest.simplified.indices.length,materialIndex:0}],
      materials:geometry.materials,bounds:geometry.bounds,frontFace:geometry.frontFace,
    };
    simplifiedHandle=await rhi.uploadRigidMesh(simplifiedMesh,{colorURL:forest.textureURL,repeatTexture:true});
    signal.throwIfAborted();
  }
  if(lodEnabled&&voxelAtlas?.atlas){
    voxelHandle=await rhi.uploadRigidMesh(voxelAtlas.atlas,{colorURL:forest.textureURL,repeatTexture:true});
    signal.throwIfAborted();
  }
  if(lodEnabled&&aggregateAtlas?.atlas){
    aggregateHandle=await rhi.uploadRigidMesh(aggregateAtlas.atlas,{colorURL:forest.textureURL,repeatTexture:true});
    signal.throwIfAborted();
  }
  const ground=await rhi.uploadRigidMesh(forest.ground.groundMesh,{colorURL:'assets/forest/ground.svg'});signal.throwIfAborted();
  const groundBounds=forest.ground.groundMesh.bounds;
  let shadowBounds={
    min:geometry.bounds.min.map((v,i)=>Math.min(v,groundBounds.min[i])),
    max:geometry.bounds.max.map((v,i)=>Math.max(v,groundBounds.max[i])),
  };
  let casterInstances=null;
  let tilePlacements=null;
  if(tileEnabled){
    const tileCount=Number.isSafeInteger(forestTileLod.tileCount)?forestTileLod.tileCount:1;
    if(!FOREST_TILE_QA_SCALES.includes(tileCount)||tileCount>FOREST_TILE_LOD_MAX_TILES)
      throw RangeError('Forest tile QA admits 1/4/16 placements only');
    const pitch=Number.isFinite(forestTileLod.pitchMeters)&&forestTileLod.pitchMeters>0
      ?forestTileLod.pitchMeters
      :tilePitchMeters(forest.trees);
    tilePlacements=createForestTileGridPlacements({scale:tileCount,pitchMeters:pitch});
    // Multi-tile: batch full-tree GPU geometry with compact local offsets. Single tile
    // keeps the canonical no-instance path (exact one-anchor control).
    if(tileCount>1){
      const offsets=forestTileCasterLocalOffsets(tilePlacements.tiles);
      const treeUnion=unionForestTileTreeBounds(geometry.bounds,offsets);
      shadowBounds={
        min:treeUnion.min.map((v,i)=>Math.min(v,groundBounds.min[i])),
        max:treeUnion.max.map((v,i)=>Math.max(v,groundBounds.max[i])),
      };
      casterInstances=Object.freeze({
        enabled:true,
        meshIndex:1,
        offsets,
        treeBounds:Object.freeze({
          min:Object.freeze(geometry.bounds.min.slice()),
          max:Object.freeze(geometry.bounds.max.slice()),
        }),
        nearAdmission:forestTileLod.nearCasterAdmission===true,
      });
    }
  }
  // Full tree mesh (+ opt-in instances); never camera LOD ranges. Ground is not instanced.
  await rhi.prepareStaticSunShadows(forestLodShadowMeshes([ground,mesh]),{
    anchor:forest.anchor,axes:forest.axes,bounds:shadowBounds,volume:forest.fog,casterInstances,
  });signal.throwIfAborted();
  await rhi.prepareLocalFog();signal.throwIfAborted();
  await rhi.prepareForestGrass?.({patch:forest.ground.patch,materialMesh:mesh,anchor:forest.anchor,axes:forest.axes,
    bounds:forest.ground.groundMesh.bounds});signal.throwIfAborted();
  const meshes=[ground,mesh];
  const meshClusters=[null,lodEnabled?null:clusters];
  if(simplifiedHandle){meshes.push(simplifiedHandle);meshClusters.push(null);}
  if(voxelHandle){meshes.push(voxelHandle);meshClusters.push(null);}
  if(aggregateHandle){meshes.push(aggregateHandle);meshClusters.push(null);}

  let meshTile=null;
  if(tileEnabled){
    const tileCount=tilePlacements.tileCount;
    const tileCommandPlan=forestTileLod.commandPlan??null;
    const shared=createForestTileSharedGeometry({
      trees:structuredClone(forest.trees),
      mesh:geometry,
      grassRange:forest.grassRange?{...forest.grassRange}:undefined,
      simplified:forest.simplified??null,
      voxelBricks:voxelAtlas?.byNodeId??null,
      aggregateProxies:aggregateAtlas?.byNodeId??null,
      voxelAtlasBytes:voxelAtlas?.atlas?meshUploadBytes(voxelAtlas.atlas):0,
      aggregateAtlasBytes:aggregateAtlas?.atlas?meshUploadBytes(aggregateAtlas.atlas):0,
      commandPlan:tileCommandPlan??undefined,
    });
    const litAcceptance=forestTileLod.litAcceptance===true&&tileCount===1;
    meshTile={
      enabled:true,
      shared,
      tiles:tilePlacements.tiles,
      meshIndex:1,
      simplifiedMeshIndex:simplifiedHandle?meshes.indexOf(simplifiedHandle):null,
      voxelMeshIndex:voxelHandle?meshes.indexOf(voxelHandle):null,
      aggregateMeshIndex:aggregateHandle?meshes.indexOf(aggregateHandle):null,
      maxPixelError:forestLod?.maxPixelError??forestTileLod.maxPixelError??2,
      enterPixels:forestLod?.enterPixels??forestTileLod.enterPixels,
      exitPixels:forestLod?.exitPixels??forestTileLod.exitPixels,
      maxRanges:forestTileLod.maxRanges??FOREST_TILE_LOD_HOST_MAX_RANGES,
      conservativeViewAdmission:forestTileLod.conservativeViewAdmission===true,
      litAcceptance,
    };
  }

  return createStaticWorldLayer({meshes,meshClusters,anchor:['x','y','z'].map(k=>forest.anchor[k]),axes:forest.axes,
    atmosphereDomain:{gravityCenter:['x','y','z'].map(k=>forest.ground.spec.body.center[k]),radiusMeters:forest.ground.spec.body.radius},
    meshLod:(hierarchy&&!tileEnabled)?{hierarchy,meshIndex:1,
      simplifiedMeshIndex:simplifiedHandle?meshes.indexOf(simplifiedHandle):null,
      voxelMeshIndex:voxelHandle?meshes.indexOf(voxelHandle):null,
      aggregateMeshIndex:aggregateHandle?meshes.indexOf(aggregateHandle):null,
      voxelBricks:voxelAtlas?.byNodeId??null,aggregateProxies:aggregateAtlas?.byNodeId??null,enabled:lodEnabled,
      maxPixelError:forestLod?.maxPixelError,enterPixels:forestLod?.enterPixels,exitPixels:forestLod?.exitPixels,
      maxRanges:forestLod?.maxRanges??FOREST_LOD_HOST_MAX_RANGES}:null,
    meshTileLod:meshTile,
    makeViewProjection(view,fov,aspect){
    const out=new Float32Array(16);math.mat4ViewProjRayMatch(out,view.camRight,view.camUp,view.camForward,fov,aspect,1,.1,1e7);return out;
  }});
}

const engineForest=Object.freeze({
  createScene:createForestScene,
  createWorld:createForestWorld,
  resolveLodQa:resolveForestLodQa,
  resolveTileLodQa:resolveForestTileLodQa,
});
if(typeof window!=='undefined')window.EngineForest=engineForest;
