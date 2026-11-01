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
    snapshotMeshSource() {
      if (typeof parent.snapshotMeshSource !== 'function' || typeof field.snapshotMeshSource !== 'function') {
        throw TypeError('Point relief mesh source parent/field');
      }
      return { kind: 'point', parent: parent.snapshotMeshSource(), field: field.snapshotMeshSource(), radius };
    },
    traceFieldForBall: undefined,
    traceStepBound(lat, lon, distance) {
      const [x, y] = field.coordinate(lat, lon);
      const outsideX = Math.max(-x, x - field.width + 1, 0);
      const outsideY = Math.max(-y, y - field.height + 1, 0);
      if (outsideX > 0 || outsideY > 0) {
        const latitudeGap = Math.min(Math.PI / 2, outsideY * Math.abs(field.step[1]) * RAD);
        const longitudeGap = Math.asin(Math.cos(lat * RAD)
          * Math.sin(Math.min(Math.PI / 2, outsideX * field.step[0] * RAD)));
        return { bound: base[6], maxStep: distance * Math.sin(Math.max(latitudeGap, longitudeGap)) };
      }
      const dx = Math.min(x, field.width - 1 - x) - field.blendCells;
      const dy = Math.min(y, field.height - 1 - y) - field.blendCells;
      if (!(dx > 0 && dy > 0)) return null;
      // This ball stays wholly inside weight=1, where the parent cancels out.
      const latitudeAngle = dy * Math.abs(field.step[1]) * RAD;
      const longitudeAngle = Math.asin(Math.cos(lat * RAD) * Math.sin(dx * field.step[0] * RAD));
      return { bound: Math.min(bound, Math.hypot(1, fineSlope) * 1.0002),
        maxStep: distance * Math.sin(Math.min(latitudeAngle, longitudeAngle)) };
    },
    pointBounds: Object.freeze({ delta, supportRadius }),
    pointFrames: frame => field.frame({ radius, ...frame }),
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

/** A second visual point window must not modify actor-owned point support. */
export function composePointReliefCamera(primary, camera, { radius, moatCells = 16 } = {}) {
  if (!primary?.pointField || !camera?.pointField || primary.cameraPointField || camera.cameraPointField
    || !Number.isInteger(moatCells) || moatCells < 1 || moatCells > 64) throw TypeError('Point relief camera fields/moat');
  const parent = primary.parentRelief, actor = primary.pointField, field = camera.pointField;
  if (actor === field) return primary;
  // Bound the camera delta against the ACTUAL composed coarse parent, not a
  // different ETOPO window retained by its source loader.
  const cameraLayer = createPointRelief(parent, field, { radius });
  const a = primary.gpuPacket(radius), b = cameraLayer.gpuPacket(radius);
  const d = a[15], c = a.length, cameraDescriptor = b[15];
  const packet = new Float32Array(c + b.length - cameraDescriptor);
  packet.set(a); packet.set(b.subarray(cameraDescriptor), c);
  packet[0] = 4; packet[d + 37] = c; packet[d + 38] = moatCells; packet[d + 39] = a[6];
  packet[c + 2] = c + POINT_RELIEF_DESCRIPTOR_FLOATS;
  packet[4] = Math.min(a[4], b[4]); packet[5] = Math.max(a[5], b[5]);
  const inner = radius + packet[4];
  const cosine = Math.cos((Math.abs(actor.center[1])
    + ((actor.height - 1) / 2 + moatCells) * Math.abs(actor.step[1])) * RAD);
  const moatSlope = 1.5 * cameraLayer.pointBounds.delta / (moatCells * inner)
    * Math.hypot(1 / (actor.step[0] * RAD * cosine), 1 / (Math.abs(actor.step[1]) * RAD));
  const slope = Math.sqrt(Math.max(0, a[6] ** 2 - 1)) + Math.sqrt(Math.max(0, b[6] ** 2 - 1))
    + Math.sqrt(Math.max(0, a[d + 3] ** 2 - 1)) + moatSlope;
  packet[6] = Math.fround(Math.hypot(1, slope) * 1.0002);
  if (!(packet[6] >= 1 && packet[6] <= 10000 && cosine > 0)) throw RangeError('Point relief camera trace bounds');
  const smooth = t => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };
  function mask(lat, lon) {
    const [x, y] = actor.coordinate(lat, lon);
    return smooth(Math.hypot(Math.max(-x, x - actor.width + 1, 0),
      Math.max(-y, y - actor.height + 1, 0)) / moatCells);
  }
  function pointFrames(frame) {
    const result = new Float32Array(64);
    result.set(actor.frame({ radius, ...frame })); result.set(field.frame({ radius, ...frame }), 32);
    return result;
  }
  return Object.freeze({ ...primary, cameraPointField: field, pointFrames,
    snapshotMeshSource() {
      if ([parent, actor, field].some(source => typeof source.snapshotMeshSource !== 'function')) {
        throw TypeError('Point camera mesh source parent/fields');
      }
      return { kind: 'point-camera', parent: parent.snapshotMeshSource(), actor: actor.snapshotMeshSource(),
        camera: field.snapshotMeshSource(), moatCells, radius };
    },
    traceFieldForBall: undefined,
    traceStepBound: undefined,
    sampleHeight(lat, lon) {
      const height = primary.sampleHeight(lat, lon), sample = field.sample(lat, lon);
      if (!sample) return height;
      return height + (sample.height - parent.sampleHeight(lat, lon)) * sample.weight * mask(lat, lon);
    },
    gpuPacket(bodyRadius, frame) {
      if (bodyRadius !== radius) throw RangeError('Point relief radius changed');
      const result = packet.slice();
      if (frame) { const frames = pointFrames(frame); result.set(frames.subarray(0, 32), d + 4); result.set(frames.subarray(32), c + 4); }
      return result;
    },
  });
}
