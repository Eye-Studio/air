/** Match the diagnostic program's static Sphere[32] ABI, not its live count.
 * Boxes are runtime-sized but reserve the same bounded fixture capacity. */
export function packControlledSceneGeometry(geometry) {
  if(geometry.spheres.length>32 || geometry.boxes.length>32)throw RangeError('Controlled scene capacity exceeded');
  const spheres=new Float32Array(32*16), boxes=new Float32Array(32*24);
  geometry.spheres.forEach((s,i)=>spheres.set([...s.center,s.radius,...s.color,s.reflectivity,s.roughness,s.emission,0,0,...s.center,0],i*16));
  geometry.boxes.forEach((b,i)=>boxes.set([...b.center,b.half[0],...b.axis_x,b.half[1],...b.axis_y,b.half[2],
    ...b.axis_z,b.reflectivity,...b.color,b.roughness,b.material_type,0,0,0],i*24));
  return {spheres,boxes};
}
