import { RELIEF_RANGE_PROBE_HELPERS } from '../relief-range-probe-fixture.mjs';

/** Empirical actor-core v4 extension; camera projection must also be enclosed.
 * This is not a blend/moat, camera-core, below-surface or portable proof.
 */
export function createReliefRangeV4CoreHelpers(source, functionRange) {
  const pins = [['globalReliefPointActorMask', 0xf88f920a], ['globalReliefPointSampleAt', 0xde81704b],
    ['globalReliefPointFrameAt', 0x279f48f8], ['reliefRangeField', 0x2402def2]];
  for (const [name, expected] of pins) {
    let hash = 2166136261;
    for (const c of functionRange(name === 'reliefRangeField' ? RELIEF_RANGE_PROBE_HELPERS : source, name).text) {
      hash = Math.imul(hash ^ c.charCodeAt(0), 16777619) >>> 0;
    }
    if (hash !== expected) throw Error(`v4 range source drift: ${name}`);
  }
  const anchor = 'if(globalRelief[0]!=3.0||!reliefRangeValid(coords.xy)';
  if (RELIEF_RANGE_PROBE_HELPERS.split(anchor).length !== 2) throw Error('v3 field guard drift');
  return RELIEF_RANGE_PROBE_HELPERS.replace(anchor,
    'if((globalRelief[0]!=3.0&&globalRelief[0]!=4.0)||!reliefRangeValid(coords.xy)') + `
fn reliefRangeLoopField(frame:PointHeightFrame,coords:vec4f,altitude:vec2f,p:ReliefRangePosition)->vec2f {
 if(globalRelief[0]==4.0){
  let d=u32(globalRelief[15]);let camera=u32(globalRelief[d+37u]);
  let cameraFrame=globalReliefPointFrameAt(camera);
  // A zero actor mask is insufficient if camera arithmetic could be nonfinite.
  let cameraCoords=reliefRangeCoordinate(cameraFrame,p);
  if(!reliefRangeValid(cameraCoords.xy)||!reliefRangeValid(cameraCoords.zw)){return reliefRangeInvalid;}
  if(!reliefRangeValid(cameraFrame.projection.zw)||any(abs(cameraFrame.projection.zw)>vec2f(12000.0))
   ||!reliefRangeValid(vec2f(cameraFrame.up.w))||cameraFrame.up.w<1.0){return reliefRangeInvalid;}
 }
 // The actor's strict weight-one core also keeps its moat mask identically0.
 // With finite camera evaluation, the added v4 camera term is zero here.
 // The existing empirical field/mix envelope still applies; not portable proof.
 return reliefRangeField(frame,coords,altitude);
}
`;
}
