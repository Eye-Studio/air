import { boundReliefPositionF32 } from './relief-position-envelope.mjs';
import { boundReliefPointCoordinateF32 } from './relief-point-coordinate-envelope.mjs';

const check = (ok, message) => { if (!ok) throw Error(`Point coordinate observer: ${message}`); };
const pair = a => Array.isArray(a) && a.length === 2 && Number.isFinite(a[0]) && Number.isFinite(a[1]) && a[0] <= a[1];
const vector = a => Array.isArray(a) && a.length === 3 && Array.from(a).every(v => Number.isFinite(v) && Math.fround(v) === v);
const outside = (value, range) => Math.max(0, range[0] - value, value - range[1]);

/** Selected raw observations only: escapes are reported, unsupported domains unresolved. */
export function analyzePointCoordinateReadback(cases, output, frame) {
  check(Array.isArray(cases) && cases.length >= 1 && cases.length <= 65536, 'bounded nonempty cases required');
  check(Buffer.isBuffer(output) && !(output.buffer instanceof SharedArrayBuffer)
    && output.length === (cases.length + 4) * 32, 'exact output extent including four tail records required');
  check((frame instanceof Float32Array || Array.isArray(frame) && Object.isFrozen(frame)) && frame.length === 32
    && !(frame.buffer instanceof SharedArrayBuffer) && Array.from(frame).every(v => Number.isFinite(v) && Math.fround(v) === v),
  'owned F32 frame or frozen 32-word F32 snapshot required');
  const ownedFrame = Float32Array.from(frame);
  for (let at = cases.length * 32; at < output.length; at += 4) check(output.readUInt32LE(at) === 0x7fc0a111, 'tail poison changed');
  let positionEscapes = 0, coordinateEscapes = 0, supported = 0, unresolved = 0, maximumCoordinateWidthCells = null;
  const worst = [];
  for (let index = 0; index < cases.length; index++) {
    const sample = cases[index];
    check(sample && Number.isSafeInteger(sample.queryIndex) && sample.queryIndex >= 0
      && vector(sample.origin) && vector(sample.direction) && Number.isFinite(sample.parameter)
      && Math.fround(sample.parameter) === sample.parameter && sample.parameter >= 0, 'finite F32 case metadata required');
    if (sample.kind === 'leaf') check(Number.isSafeInteger(sample.leafIndex) && sample.leafIndex >= 0
      && [0, .25, .5, .75, 1].includes(sample.fraction) && pair(sample.interval) && sample.interval[0] >= 0
      && sample.parameter >= sample.interval[0] && sample.parameter <= sample.interval[1]
      && pair(sample.fieldBound) && typeof sample.numericallyClear === 'boolean', 'bounded leaf metadata required');
    else check(sample.kind === 'hit-root-control' && sample.parameter > 0, 'known positive-root control kind required');
    const values = Array.from({ length: 8 }, (_, lane) => output.readFloatLE(index * 32 + lane * 4));
    check(values.every(Number.isFinite), 'finite eight-lane output required');
    check(values[6] === 0 && values[7] === 0, 'coordinate padding lanes must be zero');
    const position = values.slice(0, 3), coordinate = values.slice(4, 6);
    const envelope = boundReliefPositionF32({ origin: [...sample.origin], direction: [...sample.direction],
      minimumT: sample.parameter, maximumT: sample.parameter });
    const positionBox = envelope.positionBox;
    const positionErrors = position.map((value, lane) => outside(value, [positionBox.minimum[lane], positionBox.maximum[lane]]));
    positionEscapes += positionErrors.filter(value => value > 0).length;
    let projection;
    try { projection = boundReliefPointCoordinateF32(ownedFrame, positionBox); }
    catch (error) {
      if (!(error instanceof RangeError) || !/^(No finite outward F32 interval|F64 interval overflow|Expected finite F64)$/.test(error.message)) throw error;
      projection = { coordinate: null, operationTreeSupported: false, reason: `Unsupported arithmetic: ${error.message}` };
    }
    let coordinateErrors = null;
    if (projection.operationTreeSupported) {
      supported++;
      const ranges = [projection.coordinate.x, projection.coordinate.y];
      coordinateErrors = coordinate.map((value, lane) => outside(value, ranges[lane]));
      coordinateEscapes += coordinateErrors.filter(value => value > 0).length;
      maximumCoordinateWidthCells = Math.max(maximumCoordinateWidthCells ?? 0, ...ranges.map(range => range[1] - range[0]));
    } else unresolved++;
    const coordinateErrorCells = Math.max(0, ...(coordinateErrors ?? [])), positionErrorWorld = Math.max(...positionErrors);
    if (coordinateErrorCells > 0 || positionErrorWorld > 0 || !projection.operationTreeSupported) {
      worst.push({ index, queryIndex: sample.queryIndex, position, coordinate, positionBox,
        coordinateBox: projection.coordinate, positionErrors, coordinateErrors, coordinateErrorCells, positionErrorWorld,
        reason: projection.reason });
      // Rank coordinate-cell errors first, then position-world errors: do not
      // add quantities with different units. Keep storage bounded throughout.
      worst.sort((a, b) => b.coordinateErrorCells - a.coordinateErrorCells || b.positionErrorWorld - a.positionErrorWorld || a.index - b.index);
      if (worst.length > 8) worst.pop();
    }
  }
  return { samples: cases.length, positionEscapes, coordinateEscapes, supported, unresolved, maximumCoordinateWidthCells, worst,
    escapeCountUnit: 'scalar lanes; position has 3 and coordinate has 2 per sample',
    worstOrdering: 'coordinate-cell error descending, then position-world error descending, then sample index',
    interpretation: 'Selected observed positions/coordinates versus bounded operation trees only; unresolved is not containment or a field certificate.',
    canRejectRay: false, portableWgslCertificate: false, mappingCertificate: false, fieldCertificate: false, performanceAccepted: false };
}
