// Offline experiment only. The declared source/preflight error allowance is
// NOT proved for arbitrary compiler factoring and is NOT runtime admission.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { transformDryStageCapture } from './dry-specular-capture.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const capturePin = 'bedb82a5c29a9902aed0dd931e0006b9ff75cfb18a15ad23937730e2ca50d68b';
const solarPin = '7955dc48bc46f6749a9206776d4fd4f62a5cb36f00cbd118fd9d7d4ec3c7e7cd';
export const POINT_MERIDIAN_MANIFEST = Object.freeze({ qaOnly: true,
  sourcePolicy: 'Experimental expanded-family source plus preflight allowance, not a proved compiler bound',
  allowance: 6.4e-5, declaredGammaOperations: 512, interval: 'actual canonical root tEnter/tExit',
  changes: 'Only trace.z becomes 1e30 when excluded and trace.w<0.5; canonical trace called once',
  canRejectRay: false, portableWgslCertificate: false, performanceAccepted: false,
  qualityAccepted: false, ordinaryAccepted: false });

export const POINT_MERIDIAN_HELPERS = `
fn qaMeridianNegativeUp8(x: f32) -> f32 {
  return bitcast<f32>(bitcast<u32>(x) - 8u);
}
fn qaMeridianNegativeDown8(x: f32) -> f32 {
  return bitcast<f32>(bitcast<u32>(x) + 8u);
}
fn qaMeridianPointExcluded(ro: vec3f, rd: vec3f, begin: f32, end: f32) -> bool {
  if (!(begin >= 0.0 && end >= begin && end <= 1e8)) { return false; }
  let frame = globalReliefPointFrameAt(u32(globalRelief[15]));
  let anchor = frame.anchor.xyz;
  let R = frame.anchor.w;
  let e = frame.east.xyz; let n = frame.north.xyz; let u = frame.up.xyz;
  let s = frame.projection.x; let c = frame.projection.y;
  if (!all(abs(ro) <= vec3f(1e8)) || !all(abs(anchor) <= vec3f(1e8)) || !(abs(R) <= 1e8)
      || !all(abs(rd) <= vec3f(1.0)) || !all(abs(e) <= vec3f(1.0))
      || !all(abs(n) <= vec3f(1.0)) || !all(abs(u) <= vec3f(1.0))
      || !(abs(s) <= 1.0 && abs(c) <= 1.0)
      || !(frame.grid.z > 0.0 && frame.grid.z <= 1e8 && abs(frame.grid.x) <= 1e8)) { return false; }
  let q = ro - anchor;
  let xA = dot(q, e); let xB = dot(rd, e);
  let hA = c * (R + dot(q, u)) - s * dot(q, n);
  let hB = c * dot(rd, u) - s * dot(rd, n);
  let large = abs(ro) + abs(anchor);
  let hFactors = abs(c) * abs(u) + abs(s) * abs(n);
  let xM0 = dot(abs(e), large); let xM1 = dot(abs(e), abs(rd));
  let hM0 = abs(c * R) + dot(hFactors, large); let hM1 = dot(hFactors, abs(rd));
  for (var endpoint = 0u; endpoint < 2u; endpoint++) {
    let t = select(begin, end, endpoint == 1u);
    let xError = 6.4e-5 * (xM0 + xM1 * t);
    let hError = 6.4e-5 * (hM0 + hM1 * t);
    let xLower = (xA + xB * t) - xError;
    let xUpper = (xA + xB * t) + xError;
    let hLower = (hA + hB * t) - hError;
    let hUpper = (hA + hB * t) + hError;
    if (!(hLower >= 1.0 && hUpper >= hLower && hUpper <= 1e30
        && xUpper <= -1.0 && xLower <= xUpper && xLower >= -1e30)) { return false; }
    let ratioLower = qaMeridianNegativeDown8(xLower / hLower);
    let ratioUpper = qaMeridianNegativeUp8(xUpper / hUpper);
    if (!(ratioLower > -0.001953125 && ratioLower <= ratioUpper && ratioUpper < 0.0)) { return false; }
    let r = ratioUpper;
    let atanUpper = qaMeridianNegativeUp8(r - r * r * r / 3.0);
    // On this negative slope domain the largest canonical angle ULP is 2^-33.
    let angleUpper = atanUpper + 4096.0 * 1.1641532182693481e-10;
    let scaled = angleUpper * frame.grid.z;
    let coordinateUpper = frame.grid.x + scaled
      + 8.0 * 1.1920928955078125e-7 * (abs(frame.grid.x) + abs(scaled) + 1.0);
    if (!(coordinateUpper < 0.0)) { return false; }
  }
  return true;
}
fn qaMeridianTrace(pos: vec3f, rd: vec3f, tangentSpeed: f32, pointExcluded: bool) -> vec4f {
  var trace = globalReliefTraceSample(pos, rd, tangentSpeed);
  if (pointExcluded && trace.w < 0.5) { trace.z = 1e30; }
  return trace;
}
`;

export function pointMeridianCandidateSource(source, selector) {
  if (typeof source !== 'string' || sha(source) !== solarPin
      || typeof selector?.functionRange !== 'function') throw Error('Exact current Solar and selector required');
  if (/\bqaMeridian\w*\b/.test(source)) throw Error('Meridian namespace collision');
  for (const marker of ['singlePointReliefSource:v3-parent1-no-camera', 'pointSampleFusion:v3-single-invocation', 'pointParentElision:exact-weight-one']) {
    if (source.split(marker).length !== 2) throw Error('Dry fused single-v3 marker drift');
  }
  const root = selector.functionRange(source, 'intersectGlobalReliefDistance');
  if (!root || source.slice(root.start, root.end) !== root.text) throw Error('Canonical root range required');
  let text = root.text;
  const replace = (before, after) => {
    if (text.split(before).length !== 2) throw Error('Canonical meridian root anchor drift');
    text = text.replace(before, after);
  };
  replace('  var t = tEnter;', '  let qaMeridianExcluded = qaMeridianPointExcluded(ro, rd, tEnter, tExit);\n  var t = tEnter;');
  replace('globalReliefTraceSample(ro + rd * t, rd, tangentSpeed)', 'qaMeridianTrace(ro + rd * t, rd, tangentSpeed, qaMeridianExcluded)');
  replace('globalReliefTraceSample(ro + rd * tNext, rd, tangentSpeed)', 'qaMeridianTrace(ro + rd * tNext, rd, tangentSpeed, qaMeridianExcluded)');
  return source.slice(0, root.start) + text + source.slice(root.end) + POINT_MERIDIAN_HELPERS;
}

export function pointMeridianCandidateCapture(bytes, selector) {
  if (!Buffer.isBuffer(bytes) || bytes.buffer instanceof SharedArrayBuffer || sha(bytes) !== capturePin) {
    throw Error('Exact current-public retained-input capture required');
  }
  const changed = transformDryStageCapture(bytes, (code, id) => id === 'specularSolarLighting'
    ? pointMeridianCandidateSource(code, selector) : code);
  const size = changed.readUInt32LE(8), meta = JSON.parse(changed.subarray(16, 16 + size));
  meta.qaDiagnostic = { ...POINT_MERIDIAN_MANIFEST, originalCaptureSha256: capturePin, originalSolarSha256: solarPin };
  const json = Buffer.from(JSON.stringify(meta)), header = Buffer.from(changed.subarray(0, 16));
  header.writeUInt32LE(json.length, 8);
  return Buffer.concat([header, json, changed.subarray(16 + size)]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (process.argv.length !== 4) throw Error('Usage: SOURCE.airspc NEW.airspc');
  const { window } = await loadRayTransport('specular');
  const bytes = pointMeridianCandidateCapture(readFileSync(process.argv[2]), window.EngineWgslModuleSelector);
  writeFileSync(process.argv[3], bytes, { flag: 'wx' }); console.log(sha(bytes));
}
