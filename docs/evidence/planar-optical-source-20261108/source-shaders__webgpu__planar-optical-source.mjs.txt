/** Unfold one canonical mirror path on an explicitly certified oriented plane.
 * A local normal does not certify a plane (not valid for spheres, water or
 * Glossy offsets). Results describe the biased renderer, not an unbiased mirror.
 * All positions use the same camera-relative/local world origin. */
export function createPlanarOpticalSourceWGSL() {
  return `
struct PlanarOpticalPath {
  cameraAndPrimaryT:vec4f,
  primaryDirectionAndSecondaryT:vec4f,
  primaryNormalAndBias:vec4f,
  reflectionOriginAndPositionTolerance:vec4f,
  reflectionDirectionAndDirectionTolerance:vec4f,
  planePointAndCertificate:vec4f,
  planeNormalAndExactMirror:vec4f,
};
struct PlanarOpticalSource {
  relativePositionAndDistance:vec4f,
  validAndResiduals:vec4f,
};
fn planarOpticalSource(path:PlanarOpticalPath)->PlanarOpticalSource {
  let invalid=PlanarOpticalSource(vec4f(0.0),vec4f(0.0));
  if(path.planePointAndCertificate.w!=1.0||path.planeNormalAndExactMirror.w!=1.0){return invalid;}
  if(!all(abs(path.cameraAndPrimaryT)<vec4f(1.0e18))||
     !all(abs(path.primaryDirectionAndSecondaryT)<vec4f(1.0e18))||
     !all(abs(path.primaryNormalAndBias)<vec4f(1.0e18))||
     !all(abs(path.reflectionOriginAndPositionTolerance)<vec4f(1.0e18))||
     !all(abs(path.reflectionDirectionAndDirectionTolerance)<vec4f(1.0e18))||
     !all(abs(path.planePointAndCertificate)<vec4f(1.0e18))||
     !all(abs(path.planeNormalAndExactMirror)<vec4f(1.0e18))){return invalid;}
  let t1=path.cameraAndPrimaryT.w;
  let t2=path.primaryDirectionAndSecondaryT.w;
  let pt=path.reflectionOriginAndPositionTolerance.w;
  let dt=path.reflectionDirectionAndDirectionTolerance.w;
  if(!(t1>0.0)||!(t2>0.0)||!(pt>0.0)||pt>0.01||!(dt>0.0)||dt>0.001){return invalid;}
  let rd=path.primaryDirectionAndSecondaryT.xyz;
  let n=path.planeNormalAndExactMirror.xyz;
  let hitN=path.primaryNormalAndBias.xyz;
  let reflected=path.reflectionDirectionAndDirectionTolerance.xyz;
  if(abs(dot(rd,rd)-1.0)>dt||abs(dot(n,n)-1.0)>dt||
     abs(dot(hitN,hitN)-1.0)>dt||abs(dot(reflected,reflected)-1.0)>dt){return invalid;}
  let camera=path.cameraAndPrimaryT.xyz;
  let plane=path.planePointAndCertificate.xyz-camera;
  let primary=rd*t1;
  let origin=path.reflectionOriginAndPositionTolerance.xyz-camera;
  let bias=path.primaryNormalAndBias.w;
  let planeResidual=abs(dot(primary-plane,n));
  let originResidual=length(origin-primary-n*bias);
  let directionResidual=max(length(hitN-n),length(reflected-reflect(rd,n)));
  if(planeResidual>pt||originResidual>pt||directionResidual>dt){return invalid;}
  let source=origin+reflected*t2;
  // Half-bias mirror plane exactly unfolds O=H+bias*n, not the true plane H.
  let virtualSource=source-2.0*n*(dot(source-plane,n)-0.5*bias);
  let distance=length(virtualSource);
  if(!(distance>0.0)||!(distance<1.0e18)){return invalid;}
  return PlanarOpticalSource(vec4f(virtualSource,distance),
    vec4f(1.0,planeResidual,originResidual,directionResidual));
}
`;
}
