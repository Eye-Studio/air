import { fineReliefLodTraceBounds, fineReliefLodSamplingBudget } from './fine-relief-render-lod.mjs';
import { createReliefWorldQuery } from './relief-world-query.mjs';
import { reliefLodAdvance } from './relief-lod-advance.mjs';

const finite = v => typeof v === 'number' && Number.isFinite(v);
const vector = v => v && ['x', 'y', 'z'].every(k => finite(v[k]) && Math.abs(v[k]) <= 2 ** 40);
const digest = async words => [...new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256',
  new Uint8Array(words.buffer, words.byteOffset, words.byteLength)))].map(n => n.toString(16).padStart(2, '0')).join('');
const stepValue = new Float64Array(1), stepBits = new BigUint64Array(stepValue.buffer);
function nextDownPositive(value) {
  if (!(value > 0)) return 0;
  stepValue[0] = value; stepBits[0]--; return stepValue[0];
}

/** Experimental CPU caller. Only the canonical callback can resolve a hit or
 * miss; engineering LOD intervals propose a prefix to exclude, not a GPU proof.
 * Capture must come from the actual scene-buffer owner with capture opted in.
 */
export async function prepareReliefLodWorldCaller({ render, owner, record, sceneBuffers, canonicalFallback } = {}) {
  const bounds = fineReliefLodTraceBounds(render);
  const capture = sceneBuffers?.captureGlobalReliefSource?.();
  if (typeof canonicalFallback !== 'function' || !owner?.isCurrent?.(record, { submitted: false })
    || !capture || capture.state !== record.sourceState.dataState || !capture.state.usable || !capture.state.enabled
    || capture.state.version !== 1 || !(capture.words instanceof Float32Array)
    || record.cpu.radius !== render.geography.radius) throw TypeError('Owned current canonical source/view required');
  const words = capture.words.slice();
  if (await digest(words) !== render.canonicalPacketSha256) throw Error('Published canonical packet does not match selected LOD source');
  if (!owner.isCurrent(record, { submitted: false }) || sceneBuffers.getGlobalReliefState() !== capture.state) {
    throw Error('World frame changed during LOD preparation');
  }
  const query = createReliefWorldQuery(owner, record), canonicalErrorM = render.maximumCanonicalErrorM;
  if (!finite(canonicalErrorM) || canonicalErrorM < 0) throw TypeError('Owned whole-field LOD residual bound required');
  const current = () => owner.isCurrent(record, { submitted: false }) && sceneBuffers.getGlobalReliefState() === capture.state;
  return Object.freeze({
    model: 'relief-lod-world-caller-engineering-v1', runtimeAdmitted: false, gpuErrorCertified: false, rootAdmitted: false,
    canonicalPacketSha256: render.canonicalPacketSha256, artifactSha256: render.artifactSha256,
    sourceState: record.sourceState, levelIndex: render.levelIndex, canonicalErrorM,
    trace({ origin, direction, originErrorM, directionError, parameterError, minT, maxT, competingMaxT, maxSteps = 64 } = {}) {
      if (!current()) throw Error('Stale LOD world source');
      if (![minT, maxT, competingMaxT].every(finite) || minT < 0 || maxT < minT || competingMaxT < minT
        || Math.max(maxT, competingMaxT) > 2 ** 40 || !Number.isInteger(maxSteps) || maxSteps < 1 || maxSteps > 256) {
        throw RangeError('Explicit bounded ray/competition domain required');
      }
      const ray = Object.freeze({ origin: origin && Object.freeze({ x: origin.x, y: origin.y, z: origin.z }),
        direction: direction && Object.freeze({ x: direction.x, y: direction.y, z: direction.z }),
        originErrorM, directionError, parameterError });
      if (!vector(ray.origin) || !vector(ray.direction) || !(Math.hypot(ray.direction.x, ray.direction.y, ray.direction.z) > 0)) {
        throw RangeError('Finite nonzero ray geometry required');
      }
      const end = Math.min(maxT, competingMaxT);
      let t = minT, advances = 0, queries = 0;
      const fallback = reason => {
        if (!current()) throw Error('Stale LOD world source');
        const domain = Object.freeze({ ...ray, minT: t, maxT: end });
        const value = canonicalFallback(domain);
        if (!current()) throw Error('LOD world source changed in canonical fallback');
        if (!finite(value) || value !== -1 && (value < t || value > end)) {
          throw RangeError('Canonical fallback must return -1 or a root inside the remaining domain');
        }
        return Object.freeze({ kind: 'canonical-result', value, reason, resumeT: t, maxT: end,
          advances, queries, runtimeAdmitted: false, gpuErrorCertified: false, rootAdmitted: false,
          sourceState: record.sourceState, canonicalErrorM, levelIndex: render.levelIndex });
      };
      const initialSample = query.evaluateRay({ ...ray, parameter: t }); queries++;
      if (initialSample.kind !== 'engineering-bound') return fallback(initialSample.reason);
      for (let iteration = 0; iteration < maxSteps && t < end; iteration++) {
        const sample = iteration === 0 ? initialSample : query.evaluateRay({ ...ray, parameter: t });
        if (iteration) queries++;
        if (sample.kind !== 'engineering-bound') return fallback(sample.reason);
        if (sample.latitudeErrorDeg > 1 || sample.longitudeErrorDeg > 1) return fallback('geographic-error-domain');
        const budget = fineReliefLodSamplingBudget(render, {
          latitudeErrorDeg: sample.latitudeErrorDeg, longitudeErrorDeg: sample.longitudeErrorDeg });
        const height = render.sampleHeight(sample.reference.latitudeDeg, sample.reference.longitudeDeg);
        // The fixed GLOBAL residual protects every point of the excluded
        // segment; a residual from just the sampled cell cannot do that.
        const error = budget.heightErrorBudgetM + canonicalErrorM;
        const positionRadiusError = Math.sqrt(3) * sample.positionErrorM;
        const low = Math.min(sample.radialHeight.minimum, sample.reference.radialHeightM - positionRadiusError);
        const high = Math.max(sample.radialHeight.maximum, sample.reference.radialHeightM + positionRadiusError);
        const speed = sample.ray.speedUpperBound;
        const radiusLower = record.cpu.radius + low;
        const domain = Math.max(0, (radiusLower - bounds.minimumRadiusM) / speed);
        const progress = reliefLodAdvance({ radialHeightMinM: low, radialHeightMaxM: high,
          heightEstimateM: height, heightErrorM: error, fieldLipschitzUpperBound: bounds.fieldLipschitzUpperBound,
          raySpeedUpperBound: speed, maxDistanceM: end - t, domainDistanceM: domain });
        if (progress.kind !== 'advance') return fallback(progress.reason);
        const next = nextDownPositive(Math.min(end, t + progress.distanceM));
        if (!(next > t)) return fallback('parameter-stagnation');
        t = next; advances++;
      }
      return fallback(t >= end ? 'domain-end' : 'work-budget');
    },
  });
}
