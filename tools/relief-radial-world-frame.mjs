// QA raw frame transport only. The GPU derives its own up/error envelopes.
const scalar = v => Number.isFinite(v) && Math.fround(v) === v && Math.abs(v) <= 1e9;
function vector(value) {
  if (!(Array.isArray(value) || value instanceof Float32Array) || value.length !== 3
    || value.buffer instanceof SharedArrayBuffer) throw TypeError('Dense nonshared three-component F32 vector required');
  const copy = Array.from(value);
  if (!copy.every(scalar)) throw TypeError('Bounded finite F32 vector required');
  return Object.freeze(copy);
}

export function encodeReliefRadialWorldFrame(frame) {
  if (!frame || typeof frame !== 'object') throw TypeError('Radial world frame required');
  const cameraPosition = vector(frame.cameraPosition), bodyCenter = vector(frame.bodyCenter);
  const cameraHeight = frame.cameraHeight, radius = frame.radius;
  if (!scalar(cameraHeight) || !scalar(radius) || radius <= 12000) throw TypeError('Bounded F32 camera height and radius >12000 required');
  const metadata = Object.freeze({ cameraPosition, cameraHeight, bodyCenter, radius });
  const bytes = Buffer.alloc(32);
  [...cameraPosition, cameraHeight, ...bodyCenter, radius].forEach((value, i) => bytes.writeFloatLE(value, i * 4));
  return Object.freeze({ bytes, frame: metadata, stride: 32 });
}
