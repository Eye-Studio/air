
@group(0) @binding(0) var<storage, read_write> results: array<vec4f>;
fn thinLensCocRadius(depth: f32, focusDistance: f32, apertureDiameter: f32, focalPixels: f32, rayCosine: f32) -> f32 {
  if (apertureDiameter <= 0.0001) { return 0.0; }
  let delta = abs(depth-focusDistance)/max(focusDistance,0.1);
  return clamp(delta*apertureDiameter*3200.0,0.0,32.0);
}
@compute @workgroup_size(1) fn checkMain(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= 9u) { return; }
  let parameters = array<vec4f,9>(vec4f(6,6,0.06,230.94010767585038),vec4f(7,6,0.06,230.94010767585038),vec4f(1000000000000,6,0.06,230.94010767585038),vec4f(-1,6,0.06,230.94010767585038),vec4f(7,6,0,230.94010767585038),vec4f(7,0,0.06,230.94010767585038),vec4f(7,6,0.06,230.94010767585038),vec4f(7,6,0.06,461.88021535170077),vec4f(0.1,6,0.4,1000));
  let cosines = array<f32,9>(1,1,1,1,1,1,0.5,1,1);
  let p = parameters[gid.x];
  results[gid.x] = vec4f(thinLensCocRadius(p.x,p.y,p.z,p.w,cosines[gid.x]),0,0,1);
}
