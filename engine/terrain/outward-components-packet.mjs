import { assertSinglePointReliefPacket } from './relief-source-capability.mjs';
import { globalReliefBoundContract, fineReliefBoundContract } from './relief-bound-contract.mjs';

const RAD = Math.PI / 180, FRAME_ALLOWANCE = 4 * 2 ** -23;
const typed = Object.getPrototypeOf(Float32Array.prototype);
const intrinsic = name => Object.getOwnPropertyDescriptor(typed, name).get;
const getLength = intrinsic('length'), getBuffer = intrinsic('buffer');
const bufferLength = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'byteLength').get;
const reject = reason => Object.freeze({ qualified: false, reason });

/** Generation-prepare only: copies/scans up to64MiB, never frame polling.
 * Checks producer metadata, not an IEEE proof of the outward WGSL guard.
 * Returned data retains no packet storage. Caller must atomically bind this
 * result to the SAME owned upload; rebases may change anchor.xyz ONLY and must
 * separately check anchor radius/body alignment against the live uniforms.
 */
export function qualifyOutwardComponentsPacket(packet) {
  try {
    if (!(packet instanceof Float32Array)) return reject('packet-type');
    const length = getLength.call(packet), buffer = getBuffer.call(packet);
    // Intrinsic ArrayBuffer getter rejects SharedArrayBuffer and spoofed views.
    bufferLength.call(buffer);
    if (length < 65 || length * 4 > 64 * 1024 * 1024) return reject('packet-budget');
    const p = new Float32Array(length); Float32Array.prototype.set.call(p, packet);
    const schema = assertSinglePointReliefPacket(p);
    if (schema.width !== schema.height * 2) return reject('parent-dimensions');
    const d = p[15], frame = p.subarray(d + 4, d + 36), radius = frame[3];
    if (!(radius >= 100000 && radius < 1e10)) return reject('radius-domain');
    const w = frame[7], h = frame[11], blend = frame[15];
    if (!(blend >= 1 && blend <= Math.min(w - 1, h - 1) / 2)
        || frame[16] !== (w - 1) / 2 || frame[17] !== (h - 1) / 2
        || !(frame[18] > 0 && frame[19] < 0) || frame[26] !== 0 || frame[27] !== 0) return reject('point-grid');
    const phi = Math.atan2(frame[20], frame[21]);
    const lambda = Math.atan2(-frame[6], frame[4]);
    const s = Math.sin(phi), c = Math.cos(phi), sl = Math.sin(lambda), cl = Math.cos(lambda);
    // Lat/lon were not retained in the packet. Reconstruct the ideal basis and
    // allow the f32 storage/reconstruction envelope, not arbitrary unit axes.
    const near = (a, b) => Math.abs(a - b) <= FRAME_ALLOWANCE;
    if (!(frame[21] > 0) || !near(frame[20], s) || !near(frame[21], c)
        || ![cl, 0, -sl].every((v, i) => near(frame[4 + i], v))
        || ![-s * sl, c, -s * cl].every((v, i) => near(frame[8 + i], v))
        || ![c * sl, s, c * cl].every((v, i) => near(frame[12 + i], v))) return reject('point-basis');
    const spanX = (w - 1) / frame[18], spanY = (h - 1) / -frame[19];
    if (!(spanX <= 5 * RAD * (1 + FRAME_ALLOWANCE) && spanY <= 5 * RAD * (1 + FRAME_ALLOWANCE))
        || Math.abs(phi) + spanY / 2 > 85 * RAD + FRAME_ALLOWANCE) return reject('point-domain');
    const samples = p.subarray(d + 40);
    let minimum = Infinity, maximum = -Infinity, dx = 0, dy = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, v = samples[i];
      minimum = Math.min(minimum, v); maximum = Math.max(maximum, v);
      if (x) dx = Math.max(dx, Math.abs(v - samples[i - 1]));
      if (y) dy = Math.max(dy, Math.abs(v - samples[i - w]));
    }
    if (!Object.is(frame[22], minimum) || !Object.is(frame[23], maximum)
        || !Object.is(frame[24], Math.fround(dx)) || !Object.is(frame[25], Math.fround(dy))) return reject('point-statistics');
    let parent = globalReliefBoundContract(p.subarray(16, 16 + schema.width * schema.height), schema.width, schema.height, radius);
    if (!Object.is(p[7], parent.northPole) || !Object.is(p[8], parent.southPole)) return reject('parent-poles');
    if (schema.hasFine) parent = fineReliefBoundContract(p.subarray(p[9], d), parent, radius, p[12]);
    if (!Object.is(p[d + 3], parent.bound)) return reject('parent-bound');
    if (!Object.is(p[4], Math.min(parent.minimum, minimum)) || !Object.is(p[5], Math.max(parent.maximum, maximum))) {
      return reject('source-envelope');
    }
    return Object.freeze({ qualified: true, reason: 'producer-v3-parent1', radius,
      hasFine: schema.hasFine, pointWidth: w, pointHeight: h, parentBound: parent.bound,
      scope: 'Owned producer-metadata consistency; empirical stored-frame envelope, not portable GPU-f32 certification' });
  } catch { return reject('malformed-packet'); }
}
