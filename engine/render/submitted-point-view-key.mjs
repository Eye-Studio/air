import { POINT_VIEW_RAY_WORDS } from '../terrain/point-view-qualification.mjs';

const words = (values, length) => Array.isArray(values) && values.length === length
  && Array.from(values).every(v => Number.isFinite(v) && Object.is(v, Math.fround(v)));

/** Geometry identity of the actual submitted f32 packet, not a full workload certificate. */
export function createSubmittedPointViewKey(frame) {
  const view = frame?.view;
  if (!Number.isSafeInteger(frame?.generation) || frame.generation < 1
    || ![frame.width, frame.height].every(n => Number.isSafeInteger(n) && n > 0 && n <= 32768)
    || !view || view.x !== 0 || view.y !== 0 || view.width !== frame.width || view.height !== frame.height
    || !words(view.uniforms, 124) || view.uniforms[0] !== frame.width || view.uniforms[1] !== frame.height
    || view.uniforms[2] !== 0 || !(view.uniforms[7] > 0 && view.uniforms[7] < 180)
    || !['full','overview-v1','single-point-v3','point-pair-v3-v4'].includes(view.source)
    || !Array.isArray(view.sourceFrame) || ![0, 32].includes(view.sourceFrame.length)
    || !words(view.sourceFrame, view.sourceFrame.length)) return null;
  const bits = new Uint32Array(new Float32Array(view.uniforms).buffer);
  return { generation: frame.generation, width: frame.width, height: frame.height, source: view.source,
    camera: POINT_VIEW_RAY_WORDS.map(i => bits[i]),
    sourceFrame: Array.from(new Uint32Array(new Float32Array(view.sourceFrame).buffer)) };
}
