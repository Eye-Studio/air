const RAD = Math.PI / 180;
export const POINT_RELIEF_DESCRIPTOR_FLOATS = 40;

/** Add point heights to the SAME radial field; keep the existing actor/camera parent. */
export function createPointRelief(parent, field, { radius } = {}) {
  if (parent?.coverage !== 'global' || parent.verticalCrs !== 3855
    || typeof parent.sampleHeight !== 'function' || typeof parent.gpuPacket !== 'function'
    || typeof field?.sample !== 'function' || typeof field.frame !== 'function'
    || field.verticalCrs !== 3855 || !Number.isFinite(radius) || radius < 100000) {
    throw TypeError('Point relief parent/field/radius');
  }
  const base = parent.gpuPacket(radius);
  if (!(base instanceof Float32Array) || ![1, 2].includes(base[0]) || base[1] !== 1
    || !base.every(Number.isFinite)) throw RangeError('Point relief parent packet');
  const minimum = Math.min(base[4], field.minimum), maximum = Math.max(base[5], field.maximum);
  const inner = radius + minimum;
  const halfLat = (field.height - 1) * Math.abs(field.step[1]) * RAD / 2;
  const halfLon = (field.width - 1) * field.step[0] * RAD / 2;
  const cosine = Math.cos(Math.abs(field.center[1]) * RAD + halfLat);
  const parentSlope = Math.sqrt(Math.max(0, base[6] ** 2 - 1));
  const fineSlope = Math.hypot(field.maximumNeighborDelta[0] / (field.step[0] * RAD * cosine),
    field.maximumNeighborDelta[1] / (Math.abs(field.step[1]) * RAD)) / inner;
  const samples = field.copySamples();
  let delta = 0;
  for (let y = 0; y < field.height; y++) for (let x = 0; x < field.width; x++) {
    const lat = field.center[1] + (y - (field.height - 1) / 2) * field.step[1];
    const lon = field.center[0] + (x - (field.width - 1) / 2) * field.step[0];
    delta = Math.max(delta, Math.abs(samples[y * field.width + x] - parent.sampleHeight(lat, lon)));
  }
  // A bilinear point value is a convex sum of its corners. Bound the parent's
  // deviation from those corner values using its certified angular gradient.
  delta += parentSlope * (radius + maximum) * Math.hypot(...field.step.map(v => v * RAD));
  const blendSlope = 1.5 * delta / (field.blendCells * inner)
    * Math.hypot(1 / (field.step[0] * RAD * cosine), 1 / (Math.abs(field.step[1]) * RAD));
  const bound = Math.fround(Math.hypot(1, Math.max(parentSlope, fineSlope) + blendSlope) * 1.0002);
  // All parent/point surface roots in the angular support lie in this ball.
  // Outside it, tracing can use the parent bound capped at entry to the ball.
  const supportRadius = Math.fround(radius * (halfLat + halfLon)
    + Math.max(Math.abs(minimum), Math.abs(maximum)) + 4);
  if (!(cosine > 0 && inner > 0 && bound >= 1 && bound <= 10000 && Number.isFinite(supportRadius))) {
    throw RangeError('Point relief trace bounds');
  }
  const descriptor = base.length, dataOffset = descriptor + POINT_RELIEF_DESCRIPTOR_FLOATS;
  const packet = new Float32Array(dataOffset + samples.length);
  packet.set(base); packet[0] = 3; packet[15] = descriptor;
  packet[4] = minimum; packet[5] = maximum; packet[6] = bound;
  packet.set([base[0], base[15], dataOffset, base[6]], descriptor);
  packet.set(field.frame({ radius, bodyCenter: [0, 0, 0], renderOrigin: [0, 0, 0] }), descriptor + 4);
  packet[descriptor + 36] = supportRadius;
  packet.set(samples, dataOffset);
  return Object.freeze({ ...parent, parentRelief: parent, pointField: field,
    sampleHeight(lat, lon) {
      const original = parent.sampleHeight(lat, lon), sample = field.sample(lat, lon);
      return sample ? original + (sample.height - original) * sample.weight : original;
    },
    gpuPacket(bodyRadius, frame) {
      if (bodyRadius !== radius) throw RangeError('Point relief radius changed');
      const result = packet.slice();
      if (frame) result.set(field.frame({ radius, ...frame }), descriptor + 4);
      return result;
    },
  });
}
