import {assembleBodyQueryModule} from './body-query-stage.mjs';
export const CAMERA_SOLAR_VERSION=3;

const cameraFunctions=['getSkyColorInternal','getPrimarySkyColorFromProMiss'];
const anchor='let sunViewOd = opticalDepthToSun(uCamPos() + localUp * SURFACE_RAY_BIAS, sunDir, atmosphereRadiusForSun, scaleHeightForSun);';
const preparation=[
  'let sunDir = normalize(u.sunDirIntensity.xyz);',
  'let localUp = normalize(uCamPos() - uBodyCenter());',
  'let atmosphereThicknessForGlow = max(BODY_ATMOSPHERE_THICKNESS * u.atmosphereColor.x, 0.1);',
  'let atmosphereRadiusForSun = uGravityBodyRadius() + atmosphereThicknessForGlow;',
  'let scaleHeightForSun = BODY_ATMOSPHERE_SCALE_HEIGHT;',
];

function inspect(source,selector) {
  if(typeof source!=='string'||typeof selector?.functionRange!=='function'||typeof selector?.maskStageComments!=='function')
    throw TypeError('Camera solar source and module selector required');
  const masked=selector.maskStageComments(source);
  if(/\b(?:CameraSolarState|cameraSolar(?:Metadata(?:Output|Main)?|Demand(?:Main|Tile)))\b/.test(masked))throw Error('Camera solar metadata namespace/double-transform collision');
  const attributes=masked.replace(/(@(?:group|binding)\s*\()\s*(0[xX][\da-fA-F]+|\d+)[ui]?\s*(\))/g,
    (_,before,value,after)=>before+Number(value)+after);
  if(/@group\s*\(\s*0\s*\)\s*@binding\s*\(\s*20\s*\)|@binding\s*\(\s*20\s*\)\s*@group\s*\(\s*0\s*\)/.test(attributes))
    throw Error('Camera solar metadata binding0:20 collision');
  const ranges=[];
  for(const name of cameraFunctions)if(new RegExp(`\\bfn\\s+${name}\\s*\\(`).test(masked)) {
    const range=selector.functionRange(source,name),body=selector.maskStageComments(range.text);
    if(body.split(anchor).length!==2)throw Error('Camera solar sky anchor drift: '+name);
    for(const line of preparation)if(body.split(line).length!==2)throw Error('Camera solar preparation drift: '+name);
    ranges.push(range);
  }
  // An exact anchor in another function must not silently acquire this policy.
  if(masked.split(anchor).length-1!==ranges.length)throw Error('Unexpected camera solar anchor location');
  return ranges;
}

/** Pure source transform. Host must supply current-view/current-generation metadata.
 * w==1 alone is admission; w!=1 executes the exact original camera query.
 * No FrameUniforms modification or change to any noncamera optical-depth query.
 */
export function buildCameraSolarConsumer(source,selector) {
  const ranges=inspect(source,selector);
  if(!ranges.length)return source;
  let result=source;
  for(const range of ranges.sort((a,b)=>b.start-a.start)) {
    const text=range.text.replace(anchor,`var sunViewOd: f32;
    if (cameraSolarMetadata.w == 1.0) {
      sunViewOd = cameraSolarMetadata.x;
    } else {
      sunViewOd = opticalDepthToSun(uCamPos() + localUp * SURFACE_RAY_BIAS, sunDir, atmosphereRadiusForSun, scaleHeightForSun);
    }`);
    result=result.slice(0,range.start)+text+result.slice(range.end);
  }
  return result+'\n@group(0) @binding(20) var<uniform> cameraSolarMetadata: vec4f;\n';
}

/** Same-frame primary demand, then at most one camera query per immutable view.
 * Shared16B storage becomes a uniform only in the later consumer pass.
 */
export function buildCameraSolarProducer(baseSource,selector,sceneLayoutEntries) {
  const ranges=inspect(baseSource,selector);
  if(!ranges.length)throw Error('Camera solar producer requires canonical camera sky anchor');
  if(!Array.isArray(sceneLayoutEntries))throw TypeError('Camera solar scene layout entries required');
  const canonical=selector.functionRange(baseSource,'opticalDepthToSun').text;
  const storage=`
struct CameraSolarState { od: f32, demand: atomic<u32>, padding: f32, valid: f32, }
@group(3) @binding(0) var<storage, read_write> cameraSolarMetadataOutput: CameraSolarState;
`;
  const originalGroups=[{entries:sceneLayoutEntries},{entries:[{binding:0,visibility:4,
    storageTexture:{access:'read-only',format:'rgba32float',viewDimension:'2d'}}]},{entries:[]}];
  const layouts=[{binding:0,visibility:4,buffer:{type:'storage',minBindingSize:16}}];
  const demand=assembleBodyQueryModule(baseSource,selector,originalGroups,storage+`
var<workgroup> cameraSolarDemandTile: atomic<u32>;
@compute @workgroup_size(8, 8, 1)
fn cameraSolarDemandMain(@builtin(global_invocation_id) gid: vec3u, @builtin(local_invocation_index) lane: u32) {
  if (lane == 0u) { atomicStore(&cameraSolarDemandTile, 0u); }
  workgroupBarrier();
  let pixel = proPixelCoord(gid);
  let dims = textureDimensions(gbufHit0);
  if (all(vec2u(pixel) < dims)) {
    if (textureLoad(gbufHit0, pixel).w < 0.0) { atomicOr(&cameraSolarDemandTile, 1u); }
  }
  workgroupBarrier();
  if (lane == 0u && atomicLoad(&cameraSolarDemandTile) != 0u) {
    atomicOr(&cameraSolarMetadataOutput.demand, 1u);
  }
}
`,'cameraSolarDemandMain',layouts);
  const entry=storage+`
@compute @workgroup_size(1, 1, 1)
fn cameraSolarMetadataMain() {
  if (atomicLoad(&cameraSolarMetadataOutput.demand) == 0u) {
    cameraSolarMetadataOutput.od = 0.0;
    cameraSolarMetadataOutput.padding = 0.0;
    cameraSolarMetadataOutput.valid = 2.0;
    return;
  }
${preparation.map(line=>'  '+line).join('\n')}
  ${anchor}
  cameraSolarMetadataOutput.od = sunViewOd;
  atomicStore(&cameraSolarMetadataOutput.demand, 0u);
  cameraSolarMetadataOutput.padding = 0.0;
  cameraSolarMetadataOutput.valid = 1.0;
}
`;
  const module=assembleBodyQueryModule(baseSource,selector,originalGroups,entry,'cameraSolarMetadataMain',layouts);
  if(selector.functionRange(module.code,'opticalDepthToSun').text!==canonical)throw Error('Camera solar canonical optical-depth function changed');
  return {...module,demand};
}
