import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

/** QA camera in the prepared mesh's query frame; never global F32 positions. */
export async function createGeographicRasterCamera(frame, { size = 65, height = 256, fov = 80 } = {}) {
  if (!Number.isInteger(size) || size < 3 || size > 129 || size % 2 !== 1
    || !Number.isFinite(height) || height <= 0 || !Number.isFinite(fov) || fov <= 0 || fov >= 170)
    throw RangeError('Bounded odd viewport and finite camera parameters required');
  const axes = frame?.axes;
  if (!Array.isArray(axes) || axes.length !== 3 || axes.some(a => !Array.isArray(a)
    || a.length !== 3 || !a.every(Number.isFinite))) throw TypeError('Prepared frame axes required');
  for (let i = 0; i < 3; i++) for (let j = i; j < 3; j++) {
    const dot = axes[i].reduce((s, v, k) => s + v * axes[j][k], 0);
    if (Math.abs(dot - (i === j ? 1 : 0)) > 1e-8) throw RangeError('Orthonormal axes required');
  }
  const [a, b, c] = axes;
  const determinant = a[0] * (b[1] * c[2] - b[2] * c[1])
    - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
  if (determinant < 0) throw RangeError('Right-handed prepared frame required');
  const right = axes[0].slice(), up = axes[2].slice(), forward = axes[1].map(v => -v);
  const eye = axes[1].map(v => Math.fround(v * height));
  const scope = { window: {} };
  vm.runInNewContext(await readFile(new URL('../../engine/character/math.js', import.meta.url), 'utf8'), scope);
  const uniforms = new Float32Array(104), xyz = a => ({ x: a[0], y: a[1], z: a[2] });
  scope.window.EngineCharacterMath.mat4ViewProjRayMatch(uniforms, xyz(right), xyz(up), xyz(forward), fov, 1, 1, .1, 1024);
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  uniforms.set(identity, 16);
  uniforms.set(eye.map(v => -v), 28);
  uniforms.set(identity, 32);
  uniforms.set(uniforms.slice(0, 16), 64);
  uniforms.set(uniforms.slice(16, 32), 80);
  const rays = new Float32Array(size * size * 8), scale = Math.tan(fov * Math.PI / 360);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const dx = (x + .5 - size / 2) / size * scale;
    const dy = -(y + .5 - size / 2) / size * scale;
    const d = forward.map((v, k) => v + right[k] * dx + up[k] * dy);
    const length = Math.hypot(...d);
    rays.set([...eye, .001, ...d.map(v => v / length), 1024], (y * size + x) * 8);
  }
  return { uniforms, rays, size, eye, right, up, forward, fov };
}
