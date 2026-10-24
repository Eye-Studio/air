// Child inputs must be radiance in their respective media, not L / n^2.
// Directional Fresnel, TIR and Beer ownership stay with the boundary caller.
export const waterRadianceInterfaceSource=`
fn waterRadianceInterfaceMix(reflection:vec3f,transmission:vec3f,fresnel:f32,
  ior:f32,exiting:bool)->vec3f {
  let eta=select(1.0/ior,ior,exiting);
  return fresnel*reflection+(1.0-fresnel)*(eta*eta)*transmission;
}
`;
