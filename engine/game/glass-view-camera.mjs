/** Camera contract for the shared glass inspection pass, all values local meters. */
export function packGlassViewCamera(scene, aspect, { exposure = 1, debug = 0 } = {}) {
  if (!Number.isFinite(aspect) || aspect <= 0 || !Number.isFinite(exposure) || exposure <= 0 || !Number.isFinite(debug)) throw new RangeError('invalid glass view settings');
  const eye = scene.camera.position, target = scene.camera.target;
  const normalized = v => { const n = Math.hypot(...v); if (!Number.isFinite(n) || n <= 0) throw new RangeError('invalid glass camera basis'); return v.map(x => x / n); };
  const forward = normalized(target.map((n, k) => n - eye[k]));
  const right = normalized([-forward[2], 0, forward[0]]);
  const up = [right[1] * forward[2] - right[2] * forward[1], right[2] * forward[0] - right[0] * forward[2], right[0] * forward[1] - right[1] * forward[0]];
  const packed = new Float32Array([...eye, Math.tan(Math.PI / 8), ...right, aspect, ...up, exposure, ...forward, debug, ...scene.dimensions]);
  if (!packed.every(Number.isFinite)) throw new RangeError('glass camera exceeds f32 range');
  return packed;
}
