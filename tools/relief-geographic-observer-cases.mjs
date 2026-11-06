import { assertOwnedHeightSnapshot } from './captured-height-hierarchies.mjs';
import { boundReliefPositionF32 } from './relief-position-envelope.mjs';
import { boundReliefGeographyF32 } from './relief-geography-envelope.mjs';
import { boundReliefParentSampleF32 } from './relief-parent-sample-envelope.mjs';
import { f32Mix } from './relief-f32-blend.mjs';
import { f32Sub } from './relief-f32-ops.mjs';

const check = (ok, text) => { if (!ok) throw Error(`Geographic observer: ${text}`); };
const vector = a => Array.isArray(a) && a.length === 3 && Array.from(a).every(v => Number.isFinite(v) && Math.fround(v) === v);
const pair = a => Array.isArray(a) && a.length === 2 && Number.isFinite(a[0]) && Number.isFinite(a[1]) && a[0] <= a[1];
const outside = (v, a) => Math.max(0, a[0] - v, v - a[1]);
function attempt(fn) {
  try { return { value: fn(), reason: null }; }
  catch (error) {
    if (!/^(Relief (F32|geographic|parent|atan2)|No finite outward F32 interval|F64 interval overflow|Expected finite F64)/.test(error.message)) throw error;
    return { value: null, reason: error.message };
  }
}

/** Selected v3 observations only. Radial altitude is observed, not certified. */
export function analyzeGeographicReadback(cases, output, snapshot, frame) {
  assertOwnedHeightSnapshot(snapshot);
  check(snapshot.version === 3, 'version3 snapshot required; v4 camera/mask composition unsupported');
  check(Array.isArray(cases) && cases.length >= 1 && cases.length <= 65536, 'bounded nonempty cases required');
  check(Buffer.isBuffer(output) && !(output.buffer instanceof SharedArrayBuffer)
    && output.length === (cases.length + 4) * 80, 'exact80B records plus four tail records required');
  check(frame && vector(frame.cameraPosition) && vector(frame.bodyCenter)
    && [frame.radius, frame.cameraHeight].every(v => Number.isFinite(v) && Math.fround(v) === v)
    && frame.radius > 0, 'F32 body/camera frame required');
  const ownedFrame = { cameraPosition: [...frame.cameraPosition], bodyCenter: [...frame.bodyCenter], radius: frame.radius, cameraHeight: frame.cameraHeight };
  for (let at = cases.length * 80; at < output.length; at += 4) check(output.readUInt32LE(at) === 0x7fc0a111, 'tail poison changed');
  let supported = 0, unresolved = 0, geographySupported = 0, parentSupported = 0, compositionSupported = 0, compositionUnresolved = 0;
  let positionEscapes = 0, directionEscapes = 0, latitudeEscapes = 0, longitudeEscapes = 0, parentEscapes = 0, compositionEscapes = 0;
  let minimumObservedRadial = Infinity, maximumObservedRadial = -Infinity;
  const worst = [];
  for (let index = 0; index < cases.length; index++) {
    const sample = cases[index];
    check(sample && Number.isSafeInteger(sample.queryIndex) && sample.queryIndex >= 0 && vector(sample.origin) && vector(sample.direction)
      && Number.isFinite(sample.parameter) && Math.fround(sample.parameter) === sample.parameter && sample.parameter >= 0, 'finite F32 case metadata required');
    if (sample.kind === 'leaf') check(Number.isSafeInteger(sample.leafIndex) && sample.leafIndex >= 0 && [0, .25, .5, .75, 1].includes(sample.fraction)
      && pair(sample.interval) && sample.interval[0] >= 0 && sample.parameter >= sample.interval[0] && sample.parameter <= sample.interval[1]
      && pair(sample.fieldBound) && typeof sample.numericallyClear === 'boolean', 'bounded leaf metadata required');
    else check(sample.kind === 'hit-root-control' && sample.parameter > 0, 'known positive-root control kind required');
    const v = Array.from({ length: 20 }, (_, lane) => output.readFloatLE(index * 80 + lane * 4));
    check(v.every(Number.isFinite), 'twenty finite output lanes required');
    check([6, 7, 10, 11, 19].every(lane => v[lane] === 0), 'zero output padding required');
    minimumObservedRadial = Math.min(minimumObservedRadial, v[18]); maximumObservedRadial = Math.max(maximumObservedRadial, v[18]);
    const position = boundReliefPositionF32({ origin: [...sample.origin], direction: [...sample.direction], minimumT: sample.parameter, maximumT: sample.parameter });
    const positionErrors = v.slice(0, 3).map((x, lane) => outside(x, [position.positionBox.minimum[lane], position.positionBox.maximum[lane]]));
    positionEscapes += positionErrors.filter(x => x > 0).length;
    const projected = attempt(() => boundReliefGeographyF32(ownedFrame, position.positionBox));
    const geographic = projected.value;
    const geographyOK = geographic?.operationTreeSupported === true;
    let directionErrors = null, latitudeError = null, longitudeError = null, parentError = null, parent = null;
    let parentReason = null;
    if (geographyOK) {
      geographySupported++;
      directionErrors = v.slice(12, 15).map((x, lane) => outside(x, geographic.direction[lane]));
      directionEscapes += directionErrors.filter(x => x > 0).length;
      latitudeError = outside(v[15], geographic.latitude); longitudeError = outside(v[16], geographic.longitude);
      latitudeEscapes += Number(latitudeError > 0); longitudeEscapes += Number(longitudeError > 0);
      const bounded = attempt(() => boundReliefParentSampleF32(snapshot, geographic));
      parent = bounded.value; parentReason = bounded.reason ?? parent?.reason;
      if (parent?.operationTreeSupported) { parentSupported++; parentError = outside(v[17], parent.height); parentEscapes += Number(parentError > 0); }
    }
    // Independent OBSERVED scalar composition. No radial/source/point bounds
    // are substituted here; this tests the recorded v3 field arithmetic only.
    const composed = attempt(() => f32Sub([v[18], v[18]], f32Mix([v[17], v[17]], [v[8], v[8]], [v[9], v[9]])));
    let compositionError = null;
    if (composed.value) { compositionSupported++; compositionError = outside(v[3], composed.value); compositionEscapes += Number(compositionError > 0); }
    else compositionUnresolved++;
    const complete = geographyOK && parent?.operationTreeSupported === true && composed.value !== null;
    if (complete) supported++; else unresolved++;
    const errors = { position: positionErrors, direction: directionErrors, latitude: latitudeError, longitude: longitudeError, parent: parentError, composition: compositionError };
    const escape = [...positionErrors, ...(directionErrors ?? []), latitudeError, longitudeError, parentError, compositionError].some(x => x > 0);
    if ((escape || !complete) && worst.length < 8) worst.push({ index, queryIndex: sample.queryIndex,
      observed: { position: v.slice(0, 3), direction: v.slice(12, 15), latitude: v[15], longitude: v[16], parentHeight: v[17], radialAltitude: v[18], pointHeight: v[8], pointWeight: v[9], field: v[3] },
      errors, geography: geographic, parentHeight: parent?.height ?? null, composition: composed.value,
      reason: projected.reason ?? geographic?.reason ?? parentReason ?? composed.reason });
  }
  return { samples: cases.length, supported, unresolved, geographySupported, parentSupported, compositionSupported, compositionUnresolved,
    positionEscapes, directionEscapes, latitudeEscapes, longitudeEscapes, parentEscapes, compositionEscapes,
    minimumObservedRadial, maximumObservedRadial, worst, logicalSha256: snapshot.logicalSha256,
    escapeCountUnit: 'scalar lanes; position/direction have three lanes, all other escape counts one per sample',
    interpretation: 'Selected v3 operation-tree observations only. Composition uses observed radial/parent/point scalars; no radial envelope or whole-ray field certificate.',
    canRejectRay: false, portableWgslCertificate: false, mappingCertificate: false, fieldCertificate: false, performanceAccepted: false };
}
