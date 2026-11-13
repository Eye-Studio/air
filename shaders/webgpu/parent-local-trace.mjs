import { buildActorPlateauTrace } from './actor-plateau-trace.mjs';

const PINS = Object.freeze({
  globalReliefHeaderOk: 0xf61438b1, globalReliefEnabled: 0x9bd8fb21,
  globalReliefIndexOk: 0x3c8ce1d1, globalReliefReadElev: 0x64d15491,
  globalReliefWrapX: 0x4365de06, globalReliefTexel: 0xde1e1bd0,
  globalReliefCoarseHeight: 0xb92376aa, globalReliefFineCoordinate: 0x4c074b0b,
  globalReliefFineWeight: 0x3a0d4264, globalReliefPrimaryHeight: 0xa9e06902,
  globalReliefSampleHeight: 0x11ae358e,
  globalReliefDirection: 0xb05833af, globalReliefLatLon: 0xd27bec75,
  globalReliefRadialAltitude: 0x162c8fef, globalReliefIntervalProduct: 0xfa20db58,
  globalReliefPointVector: 0x0d761739, globalReliefField: 0x59e9b086,
  globalReliefPointFrameAt: 0x279f48f8, globalReliefPointFrame: 0xd3cbac27,
  globalReliefPointDistanceAt: 0xa22c2b87,
  pointHeightCoordinate: 0x9f3f7bda,
  globalReliefTraceSample: 0xca82fedf, globalReliefPointTraceDistance: 0xc5af8e4d,
  intersectGlobalReliefDistance: 0xb3525c92,
});

const CALL = `      let localParent = parentLocalTrace(pos, rd, tangentSpeed, distance, ll);
      if (localParent.w == 1.0) { return localParent; }
`;

const HELPERS = `struct ParentLocalBounds { dx:vec2f, dy:vec2f, heights:vec2f, valid:bool, }
fn parentLocalGrid(first:vec2i, width:i32, offset:i32) -> ParentLocalBounds {
  var dx=vec2f(1e30,-1e30); var dy=vec2f(1e30,-1e30);
  var heights=vec2f(1e30,-1e30); var previous=vec4f(0.0);
  for(var y=0; y<4; y++) {
    let row=globalReliefPointVector(u32(offset+(first.y+y)*width+first.x));
    if(!all(abs(row)<=vec4f(12000.0))) { return ParentLocalBounds(dx,dy,heights,false); }
    heights=vec2f(min(heights.x,min(min(row.x,row.y),min(row.z,row.w))),
      max(heights.y,max(max(row.x,row.y),max(row.z,row.w))));
    let delta=row.yzw-row.xyz;
    dx=vec2f(min(dx.x,min(min(delta.x,delta.y),delta.z)),max(dx.y,max(max(delta.x,delta.y),delta.z)));
    if(y>0) { let v=row-previous;
      dy=vec2f(min(dy.x,min(min(v.x,v.y),min(v.z,v.w))),max(dy.y,max(max(v.x,v.y),max(v.z,v.w)))); }
    previous=row;
  }
  return ParentLocalBounds(dx,dy,heights,true);
}
// x/y are real-reference weight extrema; z/w are signed degree derivatives.
// Reject a domain crossing any support or smoothstep plateau boundary.
fn parentLocalAxis(domain:vec2f) -> vec4f {
  if(!(domain.x>0.0 && domain.y<10.0 && domain.x<=domain.y)) { return vec4f(1.0,-1.0,0.0,0.0); }
  if(domain.x>0.5 && domain.y<9.5) { return vec4f(1.0,1.0,0.0,0.0); }
  if(domain.y<0.5) {
    return vec4f(smoothstep(vec2f(0.0),vec2f(0.5),domain),0.0,3.0);
  }
  if(domain.x>9.5) {
    return vec4f(smoothstep(vec2f(0.0),vec2f(0.5),vec2f(10.0)-domain.yx),-3.0,0.0);
  }
  return vec4f(1.0,-1.0,0.0,0.0);
}
fn parentLocalTrace(pos:vec3f, rd:vec3f, tangentSpeed:f32, pointReach:f32, ll:vec2f) -> vec4f {
  let invalid=vec4f(0.0,0.0,0.0,-1.0);
  // Called only from the already validated v3/v4 parent-only route. Parent v2
  // has a second geographic correction and is deliberately unsupported.
  if(globalRelief[u32(globalRelief[15])]!=1.0) { return invalid; }
  let direction=globalReliefDirection(pos);
  if(!(abs(direction.x)>=1.1754943508222875e-38 && abs(direction.x)<=1.0
    && abs(direction.z)>=1.1754943508222875e-38 && abs(direction.z)<=1.0)) { return invalid; }
  let size=vec2f(globalRelief[2],globalRelief[3]);
  if(!(all(size>=vec2f(4.0)) && all(size<=vec2f(4320.0,2160.0)) && all(size==floor(size))
    && abs(ll.x)<89.0 && abs(ll.y)<180.0 && pointReach>1.0)) { return invalid; }
  var lonN=ll.y+180.0;
  lonN=lonN-360.0*floor(lonN/360.0);
  if(lonN<0.0) { lonN=lonN+360.0; }
  let coordinate=vec2f(lonN/360.0*size.x-0.5,(90.0-ll.x)/180.0*size.y-0.5);
  let lower=floor(coordinate)-vec2f(1.0); let upper=lower+vec2f(3.0);
  if(!(all(lower>=vec2f(0.0)) && all(upper<=size-vec2f(1.0))
    && all(coordinate-lower>vec2f(0.125)) && all(upper-coordinate>vec2f(0.125)))) { return invalid; }
  // Geographic rectangle: longitude then latitude. No periodic or polar edge.
  var lo=vec2f((lower.x+0.5)/size.x*360.0-180.0,90.0-(upper.y+0.5)/size.y*180.0);
  var hi=vec2f((upper.x+0.5)/size.x*360.0-180.0,90.0-(lower.y+0.5)/size.y*180.0);
  var fineFirst=vec2i(0); var wx=vec4f(0.0); var wy=vec4f(0.0);
  let hasFine=globalRelief[9]!=0.0;
  if(hasFine) {
    if(globalRelief[10]!=602.0 || globalRelief[13]!=0.5 || globalRelief[14]!=10800.0) { return invalid; }
    let fineCoordinate=globalReliefFineCoordinate(ll.x,ll.y);
    let cell=fineCoordinate*60.0+vec2f(0.5);
    let fl=floor(cell)-vec2f(1.0); let fu=fl+vec2f(3.0);
    if(!(all(fl>=vec2f(0.0)) && all(fu<=vec2f(601.0))
      && all(cell-fl>vec2f(0.125)) && all(fu-cell>vec2f(0.125)))) { return invalid; }
    let eastLow=(fl.x-0.5)/60.0; let eastHigh=(fu.x-0.5)/60.0;
    let northLow=(fl.y-0.5)/60.0; let northHigh=(fu.y-0.5)/60.0;
    wx=parentLocalAxis(vec2f(eastLow,eastHigh)); wy=parentLocalAxis(vec2f(northLow,northHigh));
    if(!(wx.x<=wx.y && wy.x<=wy.y)) { return invalid; }
    let baseLon=globalRelief[11]*5.0-180.0;
    let baseLat=90.0-globalRelief[12]*5.0;
    let fineLo=vec2f(baseLon+eastLow,baseLat-northHigh);
    let fineHi=vec2f(baseLon+eastHigh,baseLat-northLow);
    // Reject the fine wrap as well as the ERP seam, instead of assuming that
    // numerically equal wrapped coordinates select the same geographic domain.
    if(!(ll.y>fineLo.x && ll.y<fineHi.x && fineLo.x> -180.0 && fineHi.x<180.0)) { return invalid; }
    lo=max(lo,fineLo); hi=min(hi,fineHi); fineFirst=vec2i(fl);
  }
  if(!(all(lo<vec2f(ll.y,ll.x)) && all(vec2f(ll.y,ll.x)<hi)
    && (lo.x>0.0 || hi.x<0.0))) { return invalid; }
  let deg=57.295779513082322865;
  let span=(hi-lo)/deg;
  let edge=min(vec2f(ll.y,ll.x)-lo,hi-vec2f(ll.y,ll.x))/deg;
  let radius=(uGravityBodyRadius()+globalRelief[4]-4.0)*0.9999;
  let outer=(uGravityBodyRadius()+globalRelief[5]+4.0)*1.0001;
  let maxLatitude=max(abs(lo.y),abs(hi.y))/deg;
  let cosMin=cos(maxLatitude)-0.00001;
  let cosMax=min(1.0,cos(max(0.0,abs(ll.x)/deg-span.y))+0.00001);
  if(!(radius>0.0 && outer>=radius && cosMin>0.000001 && all(edge>vec2f(0.0))
    && all(span<vec2f(1.57079632679)))) { return invalid; }
  let reach=min(pointReach,radius*min(sin(edge.y),cosMin*sin(edge.x))-2.0);
  let rdLen=length(rd); let bound=globalRelief[u32(globalRelief[15])+3u];
  if(!(rdLen>1e-12 && rdLen<1e20 && tangentSpeed>=0.0 && tangentSpeed<=rdLen
    && bound>=1.0 && bound<=10000.0 && reach>1.0 && reach<1e20)) { return invalid; }
  // Same expression as the original parent-only branch: no full-field elision.
  let field=globalReliefRadialAltitude(pos)-globalReliefSampleHeight(ll.x,ll.y);
  let rate=min(bound*rdLen,rdLen+sqrt(max(0.0,bound*bound-1.0))*tangentSpeed);
  if(!(abs(field)<1e20 && rate>0.0 && rate<1e20 && reach>abs(field)/rate*rdLen)) { return invalid; }
  let coarse=parentLocalGrid(vec2i(lower),i32(size.x),16);
  if(!coarse.valid) { return invalid; }
  let east=normalize(cross(vec3f(0.0,1.0,0.0),direction)); let north=cross(direction,east);
  // Inherit the existing point-local basis/radius variation allowances. These
  // engineering margins are NOT a universal rounded-WGSL derivative proof.
  let eastSpeed=globalReliefIntervalProduct(vec2f(dot(rd,east))+vec2f(-1.0,1.0)*span.x*rdLen,
    vec2f(1.0/(outer*cosMax),1.0/(radius*cosMin)))*deg;
  let northSpeed=globalReliefIntervalProduct(vec2f(dot(rd,north))+vec2f(-1.0,1.0)*(span.x+span.y)*rdLen,
    vec2f(1.0/outer,1.0/radius))*deg;
  let coarseRate=globalReliefIntervalProduct(coarse.dx*(size.x/360.0),eastSpeed)
    +globalReliefIntervalProduct(coarse.dy.yx*(-size.y/180.0),northSpeed);
  var heightRate=coarseRate;
  if(hasFine) {
    let fine=parentLocalGrid(fineFirst,602,i32(globalRelief[9]));
    if(!fine.valid) { return invalid; }
    let fineRate=globalReliefIntervalProduct(fine.dx*60.0,eastSpeed)
      +globalReliefIntervalProduct(fine.dy.yx*(-60.0),northSpeed);
    let weight=globalReliefIntervalProduct(wx.xy,wy.xy);
    let weightLongitude=globalReliefIntervalProduct(wx.zw,wy.xy);
    let weightLatitude=-globalReliefIntervalProduct(wx.xy,wy.zw).yx;
    let weightRate=globalReliefIntervalProduct(weightLongitude,eastSpeed)
      +globalReliefIntervalProduct(weightLatitude,northSpeed);
    let contrast=vec2f(fine.heights.x-coarse.heights.y,fine.heights.y-coarse.heights.x);
    heightRate=globalReliefIntervalProduct(vec2f(1.0)-weight.yx,coarseRate)
      +globalReliefIntervalProduct(weight,fineRate)+globalReliefIntervalProduct(contrast,weightRate);
  }
  let radialRate=vec2f(dot(rd,direction))+vec2f(-1.0,1.0)*(span.x+span.y)*rdLen;
  let derivative=radialRate-heightRate.yx;
  let localBound=(max(abs(derivative.x),abs(derivative.y))*1.001+0.0001*rdLen)/rdLen;
  if(!(localBound>0.0 && localBound*rdLen>0.0 && localBound*rdLen<rate)) { return invalid; }
  return vec4f(field,localBound,reach,1.0);
}
`;

/** OFF, validated immutable v3/v4 parent-v1 packets only. No registration,
 * resource or field/marcher change. Reach and rounding assumptions inherit the
 * existing local trace; source checks are not numerical/GPU/root acceptance.
 * Fine support, blend-boundary, seam and polar crossings deliberately fall back.
 */
export function buildParentLocalTrace(source, functionRange, options = {}) {
  if (typeof source !== 'string' || source.length > 4 * 1024 * 1024
    || typeof functionRange !== 'function' || !options || typeof options !== 'object'
    || Array.isArray(options) || Object.keys(options).some(k => k !== 'actorPlateau')
    || (options.actorPlateau !== undefined && typeof options.actorPlateau !== 'boolean')
    || source.includes('parentLocal') || source.includes('ParentLocal')) throw TypeError('Fresh canonical parent local source/options required');
  const receipt = '// pointPairReliefSource:v3-v4-parent1';
  const specialized = source.startsWith(receipt + '\n');
  if (source.includes('pointPairReliefSource') && (!specialized || source.split(receipt).length !== 2))
    throw Error('Parent local receipt drift');
  const pins = specialized ? { ...PINS, globalReliefHeaderOk: 0x10025c90,
    globalReliefSampleHeight: 0x4abc1896 } : { ...PINS, globalReliefParentVersion: 0x053830b7 };
  for (const [name, expected] of Object.entries(pins)) {
    const matches = [...source.matchAll(new RegExp(`\\bfn\\s+${name}\\s*\\(`, 'g'))];
    if (matches.length !== 1) throw Error(`Parent local range drift: ${name}`);
    const r = functionRange(source, name);
    if (!r || !Number.isSafeInteger(r.start) || !Number.isSafeInteger(r.end)
      || r.start !== matches[0].index || r.end <= r.start || r.end > source.length
      || source.slice(r.start, r.end) !== r.text) throw Error(`Parent local range drift: ${name}`);
    let hash = 2166136261;
    for (let i = 0; i < r.text.length; i++) hash = Math.imul(hash ^ r.text.charCodeAt(i), 16777619) >>> 0;
    if (hash !== expected) throw Error(`Parent local policy drift: ${name}`);
  }
  // Authenticate the original trace FIRST. Never accept an arbitrary already
  // transformed source merely because an actor helper name is present.
  let result = options.actorPlateau ? buildActorPlateauTrace(source, functionRange) : source;
  const trace = functionRange(result, 'globalReliefTraceSample');
  const anchor = `    if (distance > 1.0) {
      let ll = globalReliefLatLon(globalReliefDirection(pos));
`;
  if (trace.text.split(anchor).length !== 2) throw Error('Parent local branch drift');
  return result.slice(0, trace.start) + HELPERS + trace.text.replace(anchor, anchor + CALL) + result.slice(trace.end);
}
