import { createPointViewRootWGSL } from './point-view-root.mjs';

function definition(source, name) {
  const marker = 'fn ' + name + '(';
  const start = source.indexOf(marker), open = source.indexOf('{', start);
  if (start < 0 || open < start || source.indexOf(marker, start + marker.length) >= 0) throw Error('Point seed shared definition: ' + name);
  let depth = 1, end = open + 1;
  while (depth && end < source.length) { if (source[end] === '{') depth++; if (source[end] === '}') depth--; end++; }
  if (depth) throw Error('Point seed shared braces: ' + name);
  return source.slice(start, end);
}

/** Small point-only writer. Host must match a live immutable source/view plan.
 * Every unsupported pixel is UNKNOWN; ordinary Trace retains canonical fallback. */
export function createPointSeedWriterWGSL({ pointFieldWGSL, globalReliefWGSL, cameraWGSL, coverageWGSL } = {}) {
  if (![pointFieldWGSL, globalReliefWGSL, cameraWGSL, coverageWGSL].every(s => typeof s === 'string' && s.length > 0))
    throw Error('Point seed canonical sources required');
  const functions = ['globalReliefRadialAltitude', 'globalReliefPointVector', 'globalReliefPointFrameAt', 'globalReliefPointFrame']
    .map(name => definition(globalReliefWGSL, name)).join('\n');
  const camera = definition(cameraWGSL, 'proCameraRay');
  const screen = definition(cameraWGSL, 'proScreenUv')
    .replaceAll('u.orbitalDetail.w', 'settings[26].w').replaceAll('u.prevCamRight.w', 'settings[29].w');
  return `
@group(0) @binding(2) var<uniform> settings: array<vec4f,31>;
@group(0) @binding(18) var<storage,read> globalRelief: array<f32>;
struct PointSeedCell { lower: vec4f, upper: vec4f, parameters: vec4f }
struct PointSeedPlan { header: vec4u, coverage: vec4u, cells: array<PointSeedCell> }
@group(1) @binding(0) var pointSeedOutput: texture_storage_2d<rgba32float,write>;
@group(1) @binding(1) var<storage,read> pointSeedPlan: PointSeedPlan;
fn uGravityBodyRadius()->f32{return settings[22].y;}
fn uCameraHeight()->f32{return settings[14].w;}
fn uCamPos()->vec3f{return settings[1].xyz;}
fn uBodyCenter()->vec3f{return settings[14].xyz;}
fn uResolution()->vec2f{return settings[0].xy;}
fn uEyeOffsetX()->f32{return settings[0].z;}
fn uFov()->f32{return settings[1].w;}
fn uCamForward()->vec3f{return normalize(settings[18].xyz);}
fn uCamRight()->vec3f{return normalize(settings[19].xyz);}
fn uCamUp()->vec3f{return normalize(settings[20].xyz);}
fn uAperture()->f32{return settings[2].z;}
fn uFocusDist()->f32{return settings[2].w;}
${pointFieldWGSL}
${functions}
${coverageWGSL}
${camera}
${screen}
fn pointSeedSourceReady()->bool {
  let size=arrayLength(&globalRelief);
  if(size<56u || globalRelief[0]!=3.0 || globalRelief[1]!=1.0 || uGravityBodyRadius()<100000.0){return false;}
  let offset=globalRelief[15];
  if(!(offset>=16.0 && offset<=f32(size-40u) && floor(offset)==offset)){return false;}
  let descriptor=u32(offset);
  let frame=globalReliefPointFrame();
  let width=frame.east.w;let height=frame.north.w;
  let data=globalRelief[descriptor+2u];
  return frame.contract.x==1.0 && frame.contract.y==3855.0 && frame.anchor.w==uGravityBodyRadius()
    && width>=3.0 && width<=1025.0 && floor(width)==width
    && height>=3.0 && height<=1025.0 && floor(height)==height
    && data>=f32(descriptor+40u) && data<=f32(size) && floor(data)==data
    && u32(data)+u32(width)*u32(height)<=size;
}
fn pointSeedField(pos:vec3f)->vec2f {
  let descriptor=u32(globalRelief[15]);
  let frame=globalReliefPointFrame();
  let sample=pointHeightSample(u32(globalRelief[descriptor+2u]),frame,pointHeightCoordinate(frame,pos));
  if(sample.y!=1.0){return vec2f(0.0);}
  let value=globalReliefRadialAltitude(pos)-sample.x;
  if(!(abs(value)<1.0e20)){return vec2f(0.0);}
  return vec2f(value,1.0);
}
${createPointViewRootWGSL({ fieldSampleFunction: 'pointSeedField', sourceHeights: true, sourceGuardFunction: 'pointSeedSourceReady' })}
fn pointSeedDistance(pixel:vec2u,dims:vec2u)->f32 {
  let header=pointSeedPlan.header;let grid=header.y;
  if(header.x!=0x50565731u || grid<1u || grid>16u || (grid&(grid-1u))!=0u
    || any(header.zw!=dims) || any(uResolution()!=vec2f(dims)) || uEyeOffsetX()!=0.0
    || arrayLength(&pointSeedPlan.cells)<grid*grid || any(pointSeedPlan.coverage.yzw!=vec3u(0u))){return -1.0;}
  let phase=settings[26].w;
  if(!(phase>=0.0 && phase<=4.0 && floor(phase)==phase)){return -1.0;}
  if((pointSeedPlan.coverage.x&(1u<<u32(phase)))==0u || !pointSeedSourceReady()){return -1.0;}
  // Match the planner's recursive floor-midpoint splits, including empty cells.
  var lower=vec2u(0u);var upper=dims;var cellIndex=vec2u(0u);
  for(var level=0u;level<4u;level++){
    if((1u<<level)>=grid){break;}
    let midpoint=(lower+upper)/2u;
    let right=pixel>=midpoint;
    cellIndex=cellIndex*2u+select(vec2u(0u),vec2u(1u),right);
    lower=select(lower,midpoint,right);upper=select(midpoint,upper,right);
  }
  let cell=pointSeedPlan.cells[cellIndex.y*grid+cellIndex.x];
  if(cell.parameters.x!=1.0 || !(cell.parameters.y>0.01 && cell.parameters.y<=50000.0)
    || !(cell.lower.w>=-12000.0 && cell.upper.w<=10000.0 && cell.lower.w<=cell.upper.w)){return -1.0;}
  let rd=proCameraRay(proScreenUv(vec2i(pixel),dims),vec2f(0.0),0.0);
  if(!all(rd>=cell.lower.xyz) || !all(rd<=cell.upper.xyz)){return -1.0;}
  let root=pointViewQualifiedRoot(uCamPos(),rd,vec2f(cell.lower.w,cell.upper.w));
  if(!(root.x>0.01 && root.x<=cell.parameters.y)){return -1.0;}
  return root.x;
}
@compute @workgroup_size(8,8) fn pointSeedMain(@builtin(global_invocation_id) id:vec3u){
  let dims=textureDimensions(pointSeedOutput);if(any(id.xy>=dims)){return;}
  let distance=pointSeedDistance(id.xy,dims);
  textureStore(pointSeedOutput,vec2i(id.xy),vec4f(0.0,0.0,0.0,distance));
}
`;
}
