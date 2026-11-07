// Fixed retained-capture diagnostic; never an ordinary renderer or cost variant.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { transformDryStageCapture } from './dry-specular-capture.mjs';
import { maskWgslComments } from './global-relief-stepper.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';

const capturePin = 'b22375741fae11784c1db0387adbd7d521e2ad518842931fed584a8119865d7d';
const solarPin = 'f811fd5d48ca0423f9bed52434955b253354448301bf25160da12c823242d3ad';
const composePin = 'd337a1ca19d61f34a7cc6b1c739e8fb093e97031134a72842b1429f335717d57';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const target = 'all(pixel == vec2i(236, 256)) || all(pixel == vec2i(559, 453))';
const reset = `  qaLongTarget = ${target};
  qaLongSample = -1; qaLongBestSample = -1;
  qaLongSteps = 0u; qaLongFixed = 0u;
  qaLongBestSteps = 0u; qaLongBestFixed = 0u; qaLongBestClass = 0u;
`;
const publication = `
  specularStageRecords[recordIndex].pad = f32(qaLongBestSteps
    | ((u32(qaLongBestSample + 1) & 15u) << 11u) | (qaLongBestClass << 15u));
  specularStageRecords[recordIndex].atmosphereDist = f32(qaLongBestFixed);`;
const fixedObservation = `
    // qaLong fixed-state observation begin
    if (!retryConservative && abs(t) <= 1.0e30 && abs(tNext) <= 1.0e30
      && all(abs(trace) <= vec4f(1.0e30)) && all(abs(nextTrace) <= vec4f(1.0e30))
      && bitcast<u32>(tNext) == bitcast<u32>(t)
      && all(bitcast<vec4u>(nextTrace) == bitcast<vec4u>(trace))) {
      qaLongFixed += 1u;
    }
    // qaLong fixed-state observation end`;
const helpers = `
var<private> qaLongTarget: bool;
var<private> qaLongSample: i32;
var<private> qaLongBestSample: i32;
var<private> qaLongSteps: u32;
var<private> qaLongFixed: u32;
var<private> qaLongBestSteps: u32;
var<private> qaLongBestFixed: u32;
var<private> qaLongBestClass: u32;
fn qaLongFinish(kind: u32) {
  if (qaLongTarget && qaLongSample >= 0 && qaLongSteps >= qaLongBestSteps) {
    qaLongBestSteps = qaLongSteps;
    qaLongBestSample = qaLongSample;
    qaLongBestClass = kind;
    qaLongBestFixed = qaLongFixed;
  }
}
`;
function once(source, before, after) {
  if (source.split(before).length !== 2) throw Error(`Long-root anchor drift: ${before}`);
  return source.replace(before, after);
}
function edit(source, range, name, transform) {
  const fn = range(source, name);
  if (!fn || source.slice(fn.start, fn.end) !== fn.text) throw Error('Invalid function range');
  return source.slice(0, fn.start) + transform(fn.text) + source.slice(fn.end);
}
function admit(source, pin) {
  if (typeof source !== 'string' || /\bqaLong\w*/.test(source) || sha(source) !== pin) {
    throw Error('Pinned post-wrap observer source required');
  }
}

export function observedSolarLongRootSource(source, range) {
  admit(source, solarPin);
  let out = edit(source, range, 'intersectGlobalReliefDistance', root => {
    let body = once(root, '  let miss = -1.0;',
      '  qaLongSteps = 0u; qaLongFixed = 0u;\n  let miss = -1.0;');
    body = once(body, 'for (var i = 0; i < stepLimit; i = i + 1) {',
      'for (var i = 0; i < stepLimit; i = i + 1) {\n    qaLongSteps += 1u;');
    body = once(body, '    let fNext = nextTrace.x;', '    let fNext = nextTrace.x;' + fixedObservation);
    for (const [value, kind] of [['t', 2], ['tNext', 3], ['tHit', 4]]) {
      body = once(body, `return ${value};`, `qaLongFinish(${kind}u); return ${value};`);
    }
    body = once(body, 'if (tNext >= tExit - 1.0e-12) { return miss; }',
      'if (tNext >= tExit - 1.0e-12) { qaLongFinish(5u); return miss; }');
    body = once(body, '  return miss;\n}', '  qaLongFinish(6u); return miss;\n}');
    if ((body.match(/\{ return miss; \}/g) || []).length !== 4) throw Error('Early root return drift');
    return body.replace(/\{ return miss; \}/g, '{ qaLongFinish(1u); return miss; }');
  });
  out = edit(out, range, 'integrateAtmosphereSegment', fn => once(fn,
    '    let odSun = opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight);',
    `    qaLongSample = i;
    let odSun = opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight);
    qaLongSample = -1;`));
  out = edit(out, range, 'specularMain', fn => {
    let body = once(fn, '  let leaf = specularStageRecords[recordIndex].leaf;',
      reset + '  let leaf = specularStageRecords[recordIndex].leaf;');
    const light = '  specularStageRecords[recordIndex].leaf.color = specularSolarLight(leaf, false);';
    return once(body, light, light + publication);
  });
  return out + helpers;
}

export function observedSolarLongRootComposeSource(source, range) {
  admit(source, composePin);
  return edit(source, range, 'specularMain', fn => once(fn,
    '  textureStore(fxTemp, pixel, vec4f(color, packAtmosphereDistance(atmosphereDist)));',
    `  var diagnostic = vec4f(0.0);
  if ((${target})
    && specularStageRecords[recordIndex].isSpecular > 0.5
    && specularStageRecords[recordIndex].base.applyReflection > 0.5) {
    let packed = u32(specularStageRecords[recordIndex].pad);
    diagnostic = vec4f(f32(packed & 2047u), f32((packed >> 11u) & 15u),
      f32(packed >> 15u), specularStageRecords[recordIndex].atmosphereDist);
  }
  textureStore(fxTemp, pixel, diagnostic);`));
}

export function observedSolarLongRootCapture(bytes, range) {
  if (!Buffer.isBuffer(bytes) || bytes.buffer instanceof SharedArrayBuffer
      || bytes.length > 512 * 1024 * 1024 || sha(bytes) !== capturePin) {
    throw Error('Exact post-wrap b223 capture required');
  }
  const size = bytes.readUInt32LE(8), original = JSON.parse(bytes.subarray(16, 16 + size));
  for (const stage of original.manifest.stages.slice(1)) {
    if (/\.\s*(?:pad|atmosphereDist)\b/.test(maskWgslComments(stage.code))) {
      throw Error('Diagnostic scratch has an ordinary consumer');
    }
  }
  const transformed = transformDryStageCapture(bytes, (code, id) => {
    if (id === 'specularSolarLighting') return observedSolarLongRootSource(code, range);
    if (id === 'specularCompose') return observedSolarLongRootComposeSource(code, range);
    return code;
  });
  const nextSize = transformed.readUInt32LE(8), meta = JSON.parse(transformed.subarray(16, 16 + nextSize));
  meta.qaDiagnostic = { kind: 'solar-long-volume-root-observer-v1', sourceSha256: capturePin,
    targets: [[236, 256], [559, 453]], channels: ['steps', 'sampleIndexPlusOne', 'terminationClass', 'fixedSteps'],
    classes: ['notObserved', 'earlyMiss', 'initialHit', 'toleranceHit', 'bracketHit', 'intervalExit', 'budgetExhausted'],
    offlineOnly: true, performanceAccepted: false, qualityAccepted: false,
    limits: 'Observed canonical bit-state repetition only, not portable compiler invariance, image or cost acceptance.' };
  const json = Buffer.from(JSON.stringify(meta)), header = Buffer.from(transformed.subarray(0, 16));
  header.writeUInt32LE(json.length, 8);
  return Buffer.concat([header, json, transformed.subarray(16 + nextSize)]);
}

export function analyzeSolarLongRootObserver(bytes) {
  const width = 788, height = 559, targets = [[236, 256], [559, 453]];
  if (!Buffer.isBuffer(bytes) || bytes.buffer instanceof SharedArrayBuffer
      || bytes.length !== width * height * 8) throw Error('Exact owned observer extent required');
  // This packet contains only exactly representable positive integers, not general half floats.
  const integers = new Map([[0, 0]]);
  for (let value = 1; value <= 1024; value++) {
    const exponent = Math.floor(Math.log2(value));
    integers.set(((exponent + 15) << 10) | ((value - 2 ** exponent) * 2 ** (10 - exponent)), value);
  }
  const indices = targets.map(([x, y]) => y * width + x), packets = [];
  for (let index = 0; index < width * height; index++) {
    const words = [0, 2, 4, 6].map(k => bytes.readUInt16LE(index * 8 + k));
    const at = indices.indexOf(index);
    if (at < 0) {
      if (words.some(word => word !== 0)) throw Error('Unexpected non-target observer publication');
      continue;
    }
    if (words.some(word => !integers.has(word))) throw Error('Noninteger or out-of-domain observer channel');
    const [steps, sample, terminationClass, fixedSteps] = words.map(word => integers.get(word));
    if (steps < 1 || sample < 1 || sample > 12 || terminationClass < 3 || terminationClass > 6
        || fixedSteps > steps || terminationClass === 6 && steps !== 1024) throw Error('Invalid observed root status');
    packets[at] = { pixel: targets[at], steps, sampleIndex: sample - 1, terminationClass,
      termination: ['notObserved', 'earlyMiss', 'initialHit', 'toleranceHit', 'bracketHit', 'intervalExit', 'budgetExhausted'][terminationClass], fixedSteps };
  }
  return { packets, performanceAccepted: false, qualityAccepted: false, rootArgumentsCaptured: false,
    limits: 'Two instrumented volume-root observations; no causal cost, stationary-state proof or ordinary image acceptance.' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 4 || process.argv[2] === process.argv[3]) throw Error('Usage: SOURCE.airspc NEW.airspc');
  const { builder } = await loadRayTransport('specular');
  writeFileSync(process.argv[3], observedSolarLongRootCapture(readFileSync(process.argv[2]), builder.functionRange), { flag: 'wx' });
}
