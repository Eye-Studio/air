import { getCharacterEdgeTopologySnapshot, validateCharacterEdgePose } from './shadow-edge-topology.mjs';

const EPSILON = 2 ** -53;
const ORIENT_ERROR = (7 + 56 * EPSILON) * EPSILON;

function requirePoint(point) {
  if (!(point instanceof Float32Array) || point.length !== 3
      || (typeof SharedArrayBuffer !== 'undefined' && point.buffer instanceof SharedArrayBuffer)
      || !point.every(Number.isFinite)) {
    throw new TypeError('Emitter point must be three finite, nonshared float32 values');
  }
}

// Shewchuk orient3d's first error filter. An uncertain sign stays zero instead
// of invoking adaptive exact arithmetic: uncertainty must retain the edge.
function faceSign(positions, a, b, c, point) {
  const ax = positions[3*a] - point[0], ay = positions[3*a+1] - point[1], az = positions[3*a+2] - point[2];
  const bx = positions[3*b] - point[0], by = positions[3*b+1] - point[1], bz = positions[3*b+2] - point[2];
  const cx = positions[3*c] - point[0], cy = positions[3*c+1] - point[1], cz = positions[3*c+2] - point[2];
  const bxcy = bx*cy, cxby = cx*by;
  const cxay = cx*ay, axcy = ax*cy;
  const axby = ax*by, bxay = bx*ay;
  const determinant = az*(bxcy-cxby) + bz*(cxay-axcy) + cz*(axby-bxay);
  const permanent = (Math.abs(bxcy)+Math.abs(cxby))*Math.abs(az)
    + (Math.abs(cxay)+Math.abs(axcy))*Math.abs(bz)
    + (Math.abs(axby)+Math.abs(bxay))*Math.abs(cz);
  const error = ORIENT_ERROR * permanent;
  return determinant > error ? 1 : determinant < -error ? -1 : 0;
}

function emitterMayIntersectFace(positions, a, b, c, emitterA, emitterB) {
  for (let axis=0;axis<3;axis++) {
    const lo=Math.min(positions[3*a+axis],positions[3*b+axis],positions[3*c+axis]);
    const hi=Math.max(positions[3*a+axis],positions[3*b+axis],positions[3*c+axis]);
    if (Math.min(emitterA[axis],emitterB[axis])>hi || Math.max(emitterA[axis],emitterB[axis])<lo) return false;
  }
  return true;
}

export function characterFaceEmitterSign(a, b, c, point) {
  for (const value of [a, b, c, point]) requirePoint(value);
  return faceSign(new Float32Array([...a, ...b, ...c]), 0, 1, 2, point);
}

/** Prospective receiver-independent candidate producer, NOT scene shadowing.
 * A manifold edge cannot be a silhouette anywhere on a line if both adjacent
 * faces have the same strict sign at BOTH emitter endpoints. Plane evaluation
 * is affine on the segment. All other cases, including uncertain signs, remain.
 */
export function createCharacterEmitterEdgeClassifier(topology) {
  const snapshot = getCharacterEdgeTopologySnapshot(topology);
  const signsA = new Int8Array(snapshot.triangleCount);
  const signsB = new Int8Array(snapshot.triangleCount);
  const candidates = new Uint32Array(snapshot.edges.length / 4);
  const boundaryFaces = new Uint32Array(snapshot.triangleCount);
  return Object.freeze({
    classify(positions, emitterA, emitterB) {
      requirePoint(emitterA); requirePoint(emitterB);
      if (!snapshot.usable) return { status: 'unsupported-topology', edgeIds: null };
      if (!validateCharacterEdgePose(topology, positions)) return { status: 'pose-mismatch', edgeIds: null };
      let uncertainFaceTests = 0;
      let boundaryCount = 0;
      for (let face = 0; face < snapshot.triangleCount; face++) {
        const base = face * 3;
        const a = snapshot.triangles[base], b = snapshot.triangles[base+1], c = snapshot.triangles[base+2];
        signsA[face] = faceSign(positions, a, b, c, emitterA);
        signsB[face] = faceSign(positions, a, b, c, emitterB);
        uncertainFaceTests += Number(signsA[face] === 0) + Number(signsB[face] === 0);
        if ((signsA[face] === 0 || signsB[face] === 0 || signsA[face] !== signsB[face])
            && emitterMayIntersectFace(positions,a,b,c,emitterA,emitterB)) {
          boundaryFaces[boundaryCount++] = face;
        }
      }
      let count = 0;
      for (let edge = 0; edge < candidates.length; edge++) {
        const face0 = snapshot.adjacentFaces[edge*2], face1 = snapshot.adjacentFaces[edge*2+1];
        const sign = signsA[face0];
        if (sign !== 0 && sign === signsB[face0] && sign === signsA[face1] && sign === signsB[face1]) continue;
        candidates[count++] = edge;
      }
      return {
        status: 'ready', edgeIds: candidates.slice(0, count),
        // Emitter/mesh intersections can change visibility without crossing a
        // silhouette edge. These faces need exact segment/triangle clipping too.
        boundaryFaceIds: boundaryFaces.slice(0, boundaryCount), requiresReceiverSeed: true,
        edgeCount: candidates.length, rejectedEdgeCount: candidates.length - count,
        faceTests: snapshot.triangleCount * 2, uncertainFaceTests,
      };
    },
  });
}
