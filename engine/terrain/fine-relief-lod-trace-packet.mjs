import { fineReliefLodTraceBounds, createFineReliefLodSamplingPacket } from './fine-relief-render-lod.mjs';

const packets = new WeakMap();

function outward(value, up) {
  if (!Number.isFinite(value)) throw RangeError('Finite trace config required');
  const f32 = new Float32Array([value]);
  const bits = new Uint32Array(f32.buffer);
  if (up ? f32[0] < value : f32[0] > value) {
    // IEEE sign-magnitude ordering reverses on the negative half, including -0.
    if (f32[0] === 0) bits[0] = up ? 1 : 0x80000001;
    else bits[0] += (f32[0] > 0) === up ? 1 : -1;
  }
  if (!Number.isFinite(f32[0])) throw RangeError('Trace config F32 overflow');
  return f32[0];
}

/** Experimental inputs only: no production traversal or GPU error admission. */
export function createFineReliefLodTracePacket(render) {
  const bounds = fineReliefLodTraceBounds(render);
  const cached = packets.get(render);
  if (cached) return cached;
  const radius = Math.fround(render.geography.radius);
  if (!Number.isFinite(radius) || radius !== render.geography.radius) {
    throw RangeError('Trace radius must be exactly finite F32');
  }
  if (radius < 100000 || radius > 2 ** 40) throw RangeError('Trace config domain');
  const sampling = createFineReliefLodSamplingPacket(render);
  const minimumHeight = outward(bounds.minimumHeightM, false);
  const minimumRadius = outward(Math.min(bounds.minimumRadiusM, radius + minimumHeight), false);
  // Rounded height expands the radial domain; transport the tangent bound with it.
  const lipschitz = Math.hypot(1,
    bounds.tangentSlopeUpperBound * bounds.minimumRadiusM / minimumRadius) * (1 + 256 * Number.EPSILON);
  const config = new Float32Array(16);
  config.set([1, radius, minimumHeight, outward(bounds.maximumHeightM, true),
    outward(lipschitz, true), minimumRadius,
    render.levelIndex, outward(render.maximumCanonicalErrorM, true)]);
  if (!(config[2] >= -12001 && config[3] <= 10001 && config[2] <= config[3]
    && config[4] >= 1 && config[4] <= 1e6 && config[5] > radius * .5
    && config[6] === render.levelIndex && config[7] >= 0)) throw RangeError('Trace config domain');
  const packet = Object.freeze({ abi: 'air-fine-lod-trace-experiment-v1', runtimeAdmitted: false,
    rootAdmitted: false, gpuErrorCertified: false,
    canonicalPacketSha256: sampling.canonicalPacketSha256, artifactSha256: sampling.artifactSha256,
    sourceGeneration: sampling.sourceGeneration, levelIndex: sampling.levelIndex,
    get words() { return sampling.words; },
    get config() { return config.slice(); } });
  packets.set(render, packet);
  return packet;
}
