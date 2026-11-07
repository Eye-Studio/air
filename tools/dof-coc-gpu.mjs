import { pathToFileURL } from 'node:url';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { runNumericGpuFixture } from './indirect-energy-gpu.mjs';

export async function buildDofCocGpuFixture() {
  const { ray, builder } = await loadRayTransport('glass');
  const fn = builder.functionRange(ray.createRayFocusMetadataWGSL(), 'thinLensCocRadius').text;
  const focal = 400 / Math.tan(Math.PI / 3);
  const cases = [[6,6,.06,focal,1], [7,6,.06,focal,1], [1e12,6,.06,focal,1],
    [-1,6,.06,focal,1], [7,6,0,focal,1], [7,0,.06,focal,1],
    [7,6,.06,focal,.5], [7,6,.06,focal*2,1], [.1,6,.4,1000,1]];
  const expected = cases.flatMap(([depth,focus,aperture,scale,cosine]) => {
    const object = depth > 0 ? depth : 1e6;
    const radius = aperture > .0001 && focus > 0 && scale > 0 && cosine > 0
      ? Math.min(32, .5*aperture*scale*Math.abs(1/Math.max(object,.1)-1/Math.max(focus,.1))/Math.max(cosine,.001)) : 0;
    return [radius,0,0,1];
  });
  const source = `
@group(0) @binding(0) var<storage, read_write> results: array<vec4f>;
${fn}
@compute @workgroup_size(1) fn checkMain(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= ${cases.length}u) { return; }
  let parameters = array<vec4f,${cases.length}>(${cases.map(c => `vec4f(${c.slice(0,4).join(',')})`).join(',')});
  let cosines = array<f32,${cases.length}>(${cases.map(c => c[4]).join(',')});
  let p = parameters[gid.x];
  results[gid.x] = vec4f(thinLensCocRadius(p.x,p.y,p.z,p.w,cosines[gid.x]),0,0,1);
}
`;
  const signature = fn.slice(0, fn.indexOf('{'));
  const legacy = `${signature}{
  if (apertureDiameter <= 0.0001) { return 0.0; }
  let delta = abs(depth-focusDistance)/max(focusDistance,0.1);
  return clamp(delta*apertureDiameter*3200.0,0.0,32.0);
}`;
  return { source, mutant: source.replace(fn, legacy), expected, workgroups: cases.length,
    controlName: 'old-coc-control', scope: 'Actual shared CoC scalar WGSL; not a full DOF image or FPS' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  buildDofCocGpuFixture().then(fixture => runNumericGpuFixture(...process.argv.slice(2), fixture))
    .catch(error => { console.error(error); process.exitCode = 1; });
