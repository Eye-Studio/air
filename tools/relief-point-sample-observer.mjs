import { boundReliefPointSampleF32 } from './relief-point-sample-envelope.mjs';

const check = (ok, message) => { if (!ok) throw Error(`Point sample observer: ${message}`); };
export function analyzePointSampleReadback(count, bytes, source) {
  check(Number.isInteger(count) && count > 0 && count <= 65536 && Buffer.isBuffer(bytes)
    && !(bytes.buffer instanceof SharedArrayBuffer) && bytes.length === (count + 4) * 48, 'exact bounded48B output required');
  for (let at = count * 48; at < bytes.length; at += 4) check(bytes.readUInt32LE(at) === 0x7fc0a111, 'tail poison changed');
  let supported = 0, unresolved = 0, outsideOnly = 0, heightEscapes = 0, weightEscapes = 0;
  let maximumHeightWidth = 0, maximumWeightWidth = 0;
  const worst = [];
  for (let index = 0; index < count; index++) {
    const value = Array.from({ length: 12 }, (_, lane) => bytes.readFloatLE(index * 48 + lane * 4));
    check(value.every(Number.isFinite), 'finite twelve-lane output required');
    check([6, 7, 10, 11].every(lane => value[lane] === 0), 'zero coordinate/sample padding required');
    const envelope = boundReliefPointSampleF32(source, { x: [value[4], value[4]], y: [value[5], value[5]] });
    if (!envelope.operationTreeSupported) { unresolved++; continue; }
    supported++; outsideOnly += Number(envelope.outsideOnly);
    maximumHeightWidth = Math.max(maximumHeightWidth, envelope.height[1] - envelope.height[0]);
    maximumWeightWidth = Math.max(maximumWeightWidth, envelope.weight[1] - envelope.weight[0]);
    const heightEscape = value[8] < envelope.height[0] || value[8] > envelope.height[1];
    const weightEscape = value[9] < envelope.weight[0] || value[9] > envelope.weight[1];
    heightEscapes += Number(heightEscape); weightEscapes += Number(weightEscape);
    if ((heightEscape || weightEscape) && worst.length < 8) worst.push({ index,
      coordinate: value.slice(4, 6), observed: value.slice(8, 10), height: envelope.height, weight: envelope.weight });
  }
  return { samples: count, supported, unresolved, outsideOnly, heightEscapes, weightEscapes,
    maximumHeightWidth, maximumWeightWidth, worst,
    interpretation: 'Actual observed-coordinate source sampling only, not whole-ray projection/field clearance or cost',
    canRejectRay: false, fieldCertificate: false, portableWgslCertificate: false, performanceAccepted: false };
}
