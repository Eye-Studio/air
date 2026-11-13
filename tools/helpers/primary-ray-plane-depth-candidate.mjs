import { createRigidPrimaryWGSL } from '../../shaders/webgpu/rigid-primary.mjs';

const DEPTH = 'length(input.position-frame.camera.xyz)';
const ENTRY = '@fragment fn fsMain(input:Surface)->PrimaryOutput {';
const HELPER = `// qaPrimaryRayPlaneDepth: OFF metre planetary-primary experiment.
fn qaPrimaryPlaneFinite(v:f32)->bool {
 return (bitcast<u32>(v)&0x7f800000u)!=0x7f800000u;
}
fn qaPrimaryPlaneFinite3(v:vec3f)->bool {
 return all((bitcast<vec3u>(v)&vec3u(0x7f800000u))!=vec3u(0x7f800000u));
}
fn qaPrimaryRayPlaneDepth(input:Surface, original:f32)->f32 {
 // Unconditional derivatives precede every guard and the original discard.
 let n=cross(dpdx(input.position),dpdy(input.position));
 let m=frame.viewProjection;
 if(any(frame.camera.xyz!=vec3f(0.0))||m[3][0]!=0.0||m[3][1]!=0.0||m[3][3]!=0.0
   ||!all(frame.motion.xy>vec2f(0.0))||!qaPrimaryPlaneFinite(frame.motion.x)||!qaPrimaryPlaneFinite(frame.motion.y)
   ||!qaPrimaryPlaneFinite(frame.motion.w)||!qaPrimaryPlaneFinite(frame.viewport.x)
   ||!qaPrimaryPlaneFinite3(input.position)||!qaPrimaryPlaneFinite3(n)) {return original;}
 let ndc=vec2f(2.0*(input.clip.x-frame.motion.w)/frame.motion.x-1.0,
   1.0-2.0*(input.clip.y-frame.viewport.x)/frame.motion.y);
 let rowX=vec3f(m[0][0],m[1][0],m[2][0]);
 let rowY=vec3f(m[0][1],m[1][1],m[2][1]);
 let rowW=vec3f(m[0][3],m[1][3],m[2][3]);
 let rawRay=cross(rowX-ndc.x*rowW,rowY-ndc.y*rowW);
 let rayLength=length(rawRay);
 if(!qaPrimaryPlaneFinite3(rawRay)||!qaPrimaryPlaneFinite(rayLength)||!(rayLength>0.0)) {return original;}
 var ray=rawRay/rayLength;
 let facing=dot(rowW,ray);
 if(!qaPrimaryPlaneFinite(facing)||facing==0.0) {return original;}
 if(facing<0.0) {ray=-ray;}
 let numerator=dot(input.position-frame.camera.xyz,n);
 let denominator=dot(ray,n);
 if(!qaPrimaryPlaneFinite3(ray)||!qaPrimaryPlaneFinite(numerator)
   ||!qaPrimaryPlaneFinite(denominator)||denominator==0.0) {return original;}
 let distance=numerator/denominator;
 if(!qaPrimaryPlaneFinite(distance)||!(distance>0.0)) {return original;}
 return distance;
}
`;

/** Ray direction solves both projection-row equations. Intersecting that ray
 * with the derivative plane avoids using the interpolated point's length as
 * the pixel-centre distance. This is a changed F32 graph, NOT a precision proof.
 * Host must authenticate camera-relative metre geometry and perspective frame.
 */
export function withPrimaryRayPlaneDepth(source) {
  if (typeof source !== 'string' || /qaPrimary(?:RayPlane|Plane)/.test(source))
    throw Error('Fresh planetary primary source required');
  // Only the exact current tiny planetary metre producer is admitted. No scaled
  // source, alternate material, comments, extra entries or arbitrary functions.
  if (source !== createRigidPrimaryWGSL({ planetMaterial: true }))
    throw Error('Canonical metre planetary primary source drift');
  if (source.split(DEPTH).length !== 2 || source.split(ENTRY).length !== 2)
    throw Error('Primary ray-plane anchors drift');
  return source.replace(DEPTH, `qaPrimaryRayPlaneDepth(input,${DEPTH})`).replace(ENTRY, HELPER + ENTRY);
}
