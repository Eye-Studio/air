import { createPointRelief, composePointReliefCamera } from './point-relief.mjs';
const FINE_SIZE = 602;
const BLEND = .5;
const wrap = value => ((value % 360) + 360) % 360;
const smooth = value => {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
};

// Select a cheaper bound only where the complete published field is identical.
// Every point of a <=distance ray lies inside this eye-centred spherical cap.
function withCameraTraceField(result, primary, camera, radius) {
  if (result === primary || !primary.detail || !camera || typeof camera.sampleHeight !== 'function') return result;
  const detail = primary.detail, point = primary.pointField;
  const supports = [{ latitude: 85 - detail.y * 5, longitude: -175 + detail.x * 5,
    halfLat: 5 + BLEND, halfLon: 5 + BLEND }];
  if (point) supports.push({ latitude: point.center[1], longitude: point.center[0],
    // Covers the largest permitted actor moat, not merely the point samples.
    halfLat: ((point.height - 1) / 2 + 64) * Math.abs(point.step[1]),
    halfLon: ((point.width - 1) / 2 + 64) * Math.abs(point.step[0]) });
  const wrapped = Object.freeze({ ...result,
    traceFieldForBall(origin, distance) {
      const r = Math.hypot(origin.x, origin.y, origin.z);
      if (!(r > distance && distance >= 0 && Number.isFinite(distance))) return wrapped;
      const radians = Math.PI / 180, angle = Math.asin(distance / r);
      const latitude = Math.asin(Math.max(-1, Math.min(1, origin.y / r))) / radians;
      const longitude = Math.atan2(origin.x, origin.z) / radians;
      const halfLat = angle / radians;
      const halfLon = Math.abs(latitude) + halfLat >= 90 ? 180
        : Math.asin(Math.min(1, Math.sin(angle) / Math.cos(latitude * radians))) / radians;
      const disjoint = supports.every(support =>
        Math.abs(latitude - support.latitude) > halfLat + support.halfLat + 1e-9
        || Math.abs(wrap(longitude - support.longitude + 180) - 180)
          > halfLon + support.halfLon + 1e-9);
      return disjoint ? camera : wrapped;
    },
  });
  return wrapped;
}

function requireField(field, label) {
  if (!field || typeof field.sampleHeight !== 'function' || typeof field.gpuPacket !== 'function') {
    throw TypeError(`${label} relief field`);
  }
}

function withMeshInterestSource(result, overview, primary, camera, radius) {
  if (result === primary) return result;
  return Object.freeze({ ...result, snapshotMeshSource() {
    if ([overview, primary, camera].some(source => typeof source?.snapshotMeshSource !== 'function')) {
      throw TypeError('Relief interests mesh source fields');
    }
    return { kind: 'interests', overview: overview.snapshotMeshSource(), primary: primary.snapshotMeshSource(),
      camera: camera.snapshotMeshSource(), radius };
  } });
}

function requireDetail(detail, label) {
  if (!detail || !Number.isInteger(detail.x) || detail.x < 0 || detail.x >= 72
    || !Number.isInteger(detail.y) || detail.y < 1 || detail.y > 33
    || detail.size !== FINE_SIZE || detail.blendDegrees !== BLEND) {
    throw RangeError(`${label} fine detail`);
  }
}

function requireV1FinePacket(packet, detail, label) {
  if (!(packet instanceof Float32Array) || packet.length < 16) throw RangeError(`${label} GPU packet`);
  if (packet[0] === 2) throw RangeError(`${label} nested v2`);
  const offset = packet[9];
  if (packet[0] !== 1 || packet[1] !== 1 || !Number.isFinite(offset) || offset !== 16 + packet[2] * packet[3]
    || packet[2] !== packet[3] * 2 || !Number.isInteger(packet[2]) || !Number.isInteger(packet[3])
    || packet[2] < 2 || packet[2] > 4320 || packet[3] < 2 || packet[3] > 2160
    || packet[4] < -12000 || packet[5] > 10000 || packet[4] > packet[5] || packet[6] < 1 || packet[6] > 10000
    || packet.length !== offset + FINE_SIZE * FINE_SIZE
    || packet[10] !== FINE_SIZE || packet[11] !== detail.x || packet[12] !== detail.y
    || packet[13] !== BLEND || packet[14] !== 10800 || packet[15] !== 0) {
    throw RangeError(`${label} v1 fine602 packet`);
  }
  for (let i = 0; i < packet.length; i++) {
    if (!Number.isFinite(packet[i])) throw RangeError(`${label} non-finite packet`);
  }
  return offset | 0;
}

/** Compose primary actor fine relief with a second camera window over the same overview. */
export function composeReliefInterests(overview, primary, camera, { radius } = {}) {
  if (primary?.pointField) {
    const parent = composeReliefInterests(overview, primary.parentRelief, camera?.parentRelief ?? camera, { radius });
    const actor = parent === primary.parentRelief ? primary : createPointRelief(parent, primary.pointField, { radius });
    const result = camera?.pointField ? composePointReliefCamera(actor, camera, { radius }) : actor;
    return withMeshInterestSource(withCameraTraceField(result, primary, camera, radius), overview, primary, camera, radius);
  }
  if (camera?.pointField) {
    const parent = composeReliefInterests(overview, primary, camera.parentRelief, { radius });
    // A first camera-only DSM must not change the ETOPO support of any authored
    // actor/prop. Protect the complete actor window, including the date seam.
    if (!primary?.detail) return parent;
    requireDetail(primary.detail, 'primary');
    const field = camera.pointField;
    const halfLon = (field.width - 1) * Math.abs(field.step[0]) / 2;
    const halfLat = (field.height - 1) * Math.abs(field.step[1]) / 2;
    const lonDelta = Math.abs(wrap(field.center[0] - (primary.detail.x * 5 - 175) + 180) - 180);
    const latDelta = Math.abs(field.center[1] - (85 - primary.detail.y * 5));
    if (!(lonDelta > 5 + halfLon + 1e-9 || latDelta > 5 + halfLat + 1e-9)) return parent;
    return createPointRelief(parent, field, { radius });
  }
  requireField(primary, 'primary');
  const primaryDetail = primary.detail;
  const cameraDetail = camera?.detail;
  if (!primaryDetail || !cameraDetail || (primaryDetail.x === cameraDetail.x && primaryDetail.y === cameraDetail.y)) {
    return primary;
  }

  requireField(overview, 'overview');
  requireField(camera, 'camera');
  if (!Number.isFinite(radius) || radius < 100000) throw RangeError('relief interests radius');
  requireDetail(primaryDetail, 'primary');
  requireDetail(cameraDetail, 'camera');

  const overviewPacket = overview.gpuPacket(radius);
  const primaryPacket = primary.gpuPacket(radius);
  const cameraPacket = camera.gpuPacket(radius);
  if (!(overviewPacket instanceof Float32Array) || overviewPacket[0] !== 1 || overviewPacket[1] !== 1
    || overviewPacket.length !== 16 + overviewPacket[2] * overviewPacket[3]
    || overviewPacket[4] < -12000 || overviewPacket[5] > 10000 || overviewPacket[4] > overviewPacket[5]
    || overviewPacket[6] < 1 || overviewPacket[6] > 10000 || overviewPacket.subarray(9, 16).some(value => value !== 0)) {
    throw RangeError('overview GPU packet');
  }
  for (let i = 0; i < overviewPacket.length; i++) {
    if (!Number.isFinite(overviewPacket[i])) throw RangeError('overview non-finite packet');
  }

  const primaryOffset = requireV1FinePacket(primaryPacket, primaryDetail, 'primary');
  const cameraOffset = requireV1FinePacket(cameraPacket, cameraDetail, 'camera');
  if (primaryOffset !== cameraOffset || overviewPacket.length !== primaryOffset) {
    throw RangeError('relief interests coarse parent');
  }
  for (const i of [1, 2, 3, 7, 8]) if (primaryPacket[i] !== overviewPacket[i] || cameraPacket[i] !== overviewPacket[i]) throw RangeError('relief interests coarse metadata mismatch');
  for (let i = 16; i < primaryOffset; i++) {
    if (primaryPacket[i] !== cameraPacket[i] || primaryPacket[i] !== overviewPacket[i]) {
      throw RangeError('relief interests coarse mismatch');
    }
  }

  const descriptorOffset = primaryPacket.length;
  const cameraDataOffset = descriptorOffset + 7;
  const packet = new Float32Array(cameraDataOffset + FINE_SIZE * FINE_SIZE);
  packet.set(primaryPacket);
  packet[0] = 2;
  packet[15] = descriptorOffset;
  packet[4] = Math.min(primaryPacket[4], cameraPacket[4]);
  packet[5] = Math.max(primaryPacket[5], cameraPacket[5]);
  packet.set([
    cameraDataOffset, FINE_SIZE, cameraDetail.x, cameraDetail.y, BLEND, 10800, BLEND,
  ], descriptorOffset);
  packet.set(cameraPacket.subarray(cameraOffset), cameraDataOffset);

  const overviewMin = overviewPacket[4], overviewMax = overviewPacket[5];
  const cameraMin = cameraPacket[4], cameraMax = cameraPacket[5];
  const hDelta = Math.max(Math.abs(cameraMin - overviewMax), Math.abs(cameraMax - overviewMin));
  const radians = Math.PI / 180;
  const maxLat = Math.max(
    Math.abs(90 - cameraDetail.y * 5),
    Math.abs(90 - (cameraDetail.y + 2) * 5),
  );
  const cosine = Math.cos(maxLat * radians);
  const inner = radius + packet[4];
  const extra = 1.5 * hDelta / (BLEND * radians * inner) * Math.hypot(1 / cosine, 1);
  const bound = Math.fround(Math.max(primaryPacket[6], cameraPacket[6] + extra) * 1.0002);
  if (!(bound >= 1 && bound <= 10000)) throw RangeError('relief interests trace bound');
  packet[6] = bound;

  const px = primaryDetail.x, py = primaryDetail.y;
  function sampleHeight(lat, lon) {
    const east = wrap(lon + 180 - px * 5);
    const south = 90 - py * 5 - lat;
    const lonOutside = east <= 10 ? 0 : Math.min(east - 10, 360 - east);
    const latOutside = Math.max(-south, south - 10, 0);
    const mask = smooth(Math.hypot(lonOutside, latOutside) / BLEND);
    const primaryHeight = primary.sampleHeight(lat, lon);
    if (!mask) return primaryHeight;
    return primaryHeight + (camera.sampleHeight(lat, lon) - overview.sampleHeight(lat, lon)) * mask;
  }

  const result = Object.freeze({
    ...primary,
    snapshotMeshSource() {
      if ([overview, primary, camera].some(source => typeof source.snapshotMeshSource !== 'function')) {
        throw TypeError('Relief interests mesh source fields');
      }
      return { kind: 'interests', overview: overview.snapshotMeshSource(), primary: primary.snapshotMeshSource(),
        camera: camera.snapshotMeshSource(), radius };
    },
    cameraDetail: Object.freeze({ ...cameraDetail }),
    sampleHeight,
    gpuPacket(bodyRadius) {
      if (bodyRadius !== radius) throw RangeError('relief interests radius changed');
      return packet.slice();
    },
  });
  return withCameraTraceField(result, primary, camera, radius);
}
