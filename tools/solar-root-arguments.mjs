// Exact retained-root arguments/state diagnostic, not a rendering variant.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { observedSolarLongRootSource } from './solar-long-root-observer.mjs';
import { transformDryStageCapture } from './dry-specular-capture.mjs';
import { maskWgslComments } from './global-relief-stepper.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';

const capturePin = 'b22375741fae11784c1db0387adbd7d521e2ad518842931fed584a8119865d7d';
const composePin = 'd337a1ca19d61f34a7cc6b1c739e8fb093e97031134a72842b1429f335717d57';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const targets = [
  { pixel: [236, 256], packetOrigin: [0, 256], sourceIndex: 236 },
  { pixel: [559, 453], packetOrigin: [512, 256], sourceIndex: 50479 },
];
const fields = ['origin.x', 'origin.y', 'origin.z', 'direction.x', 'direction.y', 'direction.z',
  'initialT', 'stateT', 'proposedT', 'initialTrace.x', 'initialTrace.y', 'initialTrace.z',
  'initialTrace.w', 'stateTrace.x', 'stateTrace.y', 'stateTrace.z', 'stateTrace.w',
  'retries', 'packedStatus', 'packedProgress', 'minT', 'maxT'];
const recordFields = ['base.camPos.x', 'base.camPos.y', 'base.camPos.z', 'base.rd.x', 'base.rd.y', 'base.rd.z',
  'base.reflOrigin.x', 'base.reflOrigin.y', 'base.reflOrigin.z',
  'base.reflDir.x', 'base.reflDir.y', 'base.reflDir.z', 'leaf.ro.x', 'leaf.ro.y', 'leaf.ro.z',
  'leaf.rd.x', 'leaf.rd.y', 'leaf.rd.z', 'pad', 'atmosphereDist', 'leaf.hit.t', 'leaf.hit.emission'];
const stateDeclarations = `
struct QaSolarArgsState {
  ro: vec3f, rd: vec3f, minT: f32, maxT: f32,
  initialT: f32, stateT: f32, proposedT: f32,
  initialTrace: vec4f, stateTrace: vec4f,
  retries: u32, repeatedT: u32, acceptedAdvances: u32,
}
var<private> qaArgsCurrent: QaSolarArgsState;
var<private> qaArgsBest: QaSolarArgsState;
`;
const initialState = `
  qaArgsCurrent.initialT = t;
  qaArgsCurrent.stateT = t;
  qaArgsCurrent.proposedT = t;
  qaArgsCurrent.initialTrace = trace;
  qaArgsCurrent.stateTrace = trace;`;
const proposedState = `
    qaArgsCurrent.proposedT = tNext;
    if (bitcast<u32>(tNext) == bitcast<u32>(t)) { qaArgsCurrent.repeatedT += 1u; }`;
const acceptedState = `
    if (bitcast<u32>(t) != bitcast<u32>(qaArgsCurrent.stateT)) { qaArgsCurrent.acceptedAdvances += 1u; }
    qaArgsCurrent.stateT = t;
    qaArgsCurrent.stateTrace = trace;`;
const oldPublication = `  specularStageRecords[recordIndex].pad = f32(qaLongBestSteps
    | ((u32(qaLongBestSample + 1) & 15u) << 11u) | (qaLongBestClass << 15u));
  specularStageRecords[recordIndex].atmosphereDist = f32(qaLongBestFixed);`;
const publication = `  specularStageRecords[recordIndex].base.camPos = qaArgsBest.ro;
  specularStageRecords[recordIndex].base.rd = qaArgsBest.rd;
  specularStageRecords[recordIndex].base.reflOrigin = vec3f(qaArgsBest.initialT, qaArgsBest.stateT, qaArgsBest.proposedT);
  specularStageRecords[recordIndex].base.reflDir = qaArgsBest.initialTrace.xyz;
  specularStageRecords[recordIndex].leaf.ro = vec3f(qaArgsBest.initialTrace.w, qaArgsBest.stateTrace.x, qaArgsBest.stateTrace.y);
  specularStageRecords[recordIndex].leaf.rd = vec3f(qaArgsBest.stateTrace.z, qaArgsBest.stateTrace.w, f32(qaArgsBest.retries));
  specularStageRecords[recordIndex].pad = f32(qaLongBestSteps
    | ((u32(qaLongBestSample + 1) & 15u) << 11u) | (qaLongBestClass << 15u));
  specularStageRecords[recordIndex].atmosphereDist = f32(qaArgsBest.repeatedT | (qaArgsBest.acceptedAdvances << 11u));
  specularStageRecords[recordIndex].leaf.hit.t = qaArgsBest.minT;
  specularStageRecords[recordIndex].leaf.hit.emission = qaArgsBest.maxT;`;
function once(source, before, after) {
  if (source.split(before).length !== 2) throw Error(`Root-arguments anchor drift: ${before}`);
  return source.replace(before, after);
}
function edit(source, range, name, transform) {
  const fn = range(source, name);
  if (!fn || source.slice(fn.start, fn.end) !== fn.text) throw Error('Invalid function range');
  return source.slice(0, fn.start) + transform(fn.text) + source.slice(fn.end);
}

export function observedSolarRootArgumentsSource(source, range) {
  if (typeof source !== 'string' || /\b(?:qaArgs\w*|QaSolarArgsState)\b/.test(source)) throw Error('Root-arguments namespace drift');
  let out = observedSolarLongRootSource(source, range); // Retains its exact Solar SHA gate.
  out = edit(out, range, 'intersectGlobalReliefDistance', root => {
    let body = once(root, '  qaLongSteps = 0u; qaLongFixed = 0u;',
      `  qaLongSteps = 0u; qaLongFixed = 0u;
  qaArgsCurrent = QaSolarArgsState();
  qaArgsCurrent.ro = ro; qaArgsCurrent.rd = rd;
  qaArgsCurrent.minT = minT; qaArgsCurrent.maxT = maxT;`);
    body = once(body, '  var f = trace.x;', '  var f = trace.x;' + initialState);
    body = once(body, '    let nextTrace = globalReliefTraceSample(ro + rd * tNext, rd, tangentSpeed);',
      '    let nextTrace = globalReliefTraceSample(ro + rd * tNext, rd, tangentSpeed);' + proposedState);
    body = once(body, '      retryConservative = true;', '      qaArgsCurrent.retries += 1u;\n      retryConservative = true;');
    return once(body, '    t = tNext;\n    f = fNext;\n    trace = nextTrace;',
      '    t = tNext;\n    f = fNext;\n    trace = nextTrace;' + acceptedState);
  });
  out = edit(out, range, 'qaLongFinish', fn => once(fn, '    qaLongBestFixed = qaLongFixed;',
    '    qaLongBestFixed = qaLongFixed;\n    qaArgsBest = qaArgsCurrent;'));
  out = edit(out, range, 'specularMain', fn => {
    const body = once(fn, '  qaLongSample = -1; qaLongBestSample = -1;',
      '  qaLongSample = -1; qaLongBestSample = -1;\n  qaArgsBest = QaSolarArgsState();');
    return once(body, oldPublication, publication);
  });
  return out + stateDeclarations;
}

export function observedSolarRootArgumentsComposeSource(source, range) {
  if (typeof source !== 'string' || sha(source) !== composePin) throw Error('Pinned original Compose required');
  return edit(source, range, 'specularMain', entry => {
    const boundary = '  let baseUv = proScreenUv(pixel, dims);';
    once(entry, boundary, boundary);
    // No ordinary composition call may consume the overwritten diagnostic fields.
    return entry.slice(0, entry.indexOf(boundary)) + `  var diagnostic = vec4f(0.0);
  if (pixel.y == 256 && ((pixel.x >= 0 && pixel.x < 22) || (pixel.x >= 512 && pixel.x < 534))) {
    let sourceIndex = select(236u, 50479u, pixel.x >= 512);
    let fieldIndex = u32(pixel.x) - select(0u, 512u, pixel.x >= 512);
    if (sourceIndex < arrayLength(&specularStageRecords)) {
      if (specularStageRecords[sourceIndex].isSpecular > 0.5
        && specularStageRecords[sourceIndex].base.applyReflection > 0.5) {
        let record = specularStageRecords[sourceIndex];
        var values = array<f32, 22>(${recordFields.map(field => `record.${field}`).join(', ')});
        let bits = bitcast<u32>(values[fieldIndex]);
        diagnostic = vec4f(f32(bits & 255u), f32((bits >> 8u) & 255u),
          f32((bits >> 16u) & 255u), f32(bits >> 24u));
      }
    }
  }
  textureStore(fxTemp, pixel, diagnostic);
}`;
  });
}

export function observedSolarRootArgumentsCapture(bytes, range) {
  if (!Buffer.isBuffer(bytes) || bytes.buffer instanceof SharedArrayBuffer
      || bytes.length > 512 * 1024 * 1024 || sha(bytes) !== capturePin) throw Error('Exact post-wrap b223 capture required');
  const size = bytes.readUInt32LE(8), original = JSON.parse(bytes.subarray(16, 16 + size));
  for (const stage of original.manifest.stages.slice(1)) {
    if (/\.\s*(?:pad|atmosphereDist)\b/.test(maskWgslComments(stage.code))) throw Error('Ordinary diagnostic scratch consumer');
  }
  const transformed = transformDryStageCapture(bytes, (code, id) => {
    if (id === 'specularSolarLighting') return observedSolarRootArgumentsSource(code, range);
    if (id === 'specularCompose') return observedSolarRootArgumentsComposeSource(code, range);
    return code;
  });
  const nextSize = transformed.readUInt32LE(8), meta = JSON.parse(transformed.subarray(16, 16 + nextSize));
  meta.qaDiagnostic = { kind: 'solar-root-arguments-v1', sourceSha256: capturePin,
    fieldOrder: fields, targets, encoding: 'one f32 bitcast to four low-to-high u8 RGBA16F integer lanes per pixel',
    offlineOnly: true, performanceAccepted: false, qualityAccepted: false,
    limits: 'Selected volume-root arguments and last accepted state, not timing, stationarity or portable invariance proof.' };
  const json = Buffer.from(JSON.stringify(meta)), header = Buffer.from(transformed.subarray(0, 16));
  header.writeUInt32LE(json.length, 8);
  return Buffer.concat([header, json, transformed.subarray(16 + nextSize)]);
}

export function analyzeSolarRootArguments(bytes) {
  const width = 788, height = 559;
  if (!Buffer.isBuffer(bytes) || bytes.buffer instanceof SharedArrayBuffer
      || bytes.length !== width * height * 8) throw Error('Exact nonshared argument readback required');
  const byteWords = new Map([[0, 0]]);
  for (let n = 1; n <= 255; n++) {
    const exponent = Math.floor(Math.log2(n));
    byteWords.set(((exponent + 15) << 10) | ((n - 2 ** exponent) * 2 ** (10 - exponent)), n);
  }
  const slots = new Map();
  const decoded = targets.map((target, packet) => {
    for (let field = 0; field < 22; field++) slots.set(target.packetOrigin[1] * width + target.packetOrigin[0] + field, [packet, field]);
    return Buffer.alloc(88);
  });
  for (let index = 0; index < width * height; index++) {
    const slot = slots.get(index);
    let bits = 0;
    for (let lane = 0; lane < 4; lane++) {
      const half = bytes.readUInt16LE(index * 8 + lane * 2);
      if (!slot) {
        if (half !== 0) throw Error('Unexpected nonpacket publication');
      } else {
        if (!byteWords.has(half)) throw Error('Exact byte integer channel required');
        bits = (bits | (byteWords.get(half) << (lane * 8))) >>> 0;
      }
    }
    if (slot) decoded[slot[0]].writeUInt32LE(bits, slot[1] * 4);
  }
  const packets = decoded.map((raw, index) => {
    const values = Array.from({ length: 22 }, (_, i) => raw.readFloatLE(i * 4));
    const status = values[18], progress = values[19], retries = values[17];
    if (![status, progress, retries].every(n => Number.isInteger(n) && n >= 0 && n < 2 ** 24)) throw Error('Invalid integer argument packet');
    const steps = status & 2047, sample = (status >>> 11) & 15, terminationClass = status >>> 15;
    const repeatedT = progress & 2047, acceptedAdvances = progress >>> 11;
    if (steps > 1024 || sample < 1 || sample > 12 || terminationClass < 1 || terminationClass > 6
        || retries > steps || repeatedT > steps || acceptedAdvances > steps - retries
        || (terminationClass <= 2 ? steps !== 0 : steps < 1)
        || (terminationClass === 6 && steps !== 1024)) throw Error('Invalid root counters/status');
    const words = Array.from({ length: 22 }, (_, i) => raw.readUInt32LE(i * 4));
    const nonfiniteFields = fields.filter((_, i) => (i < 17 || i >= 20) && !Number.isFinite(values[i]));
    const display = values.map(n => Number.isFinite(n) ? n : null);
    return { ...structuredClone(targets[index]), words, wordsHex: words.map(n => '0x' + n.toString(16).padStart(8, '0')),
      origin: display.slice(0, 3), direction: display.slice(3, 6), initialT: display[6], stateT: display[7], proposedT: display[8],
      initialTrace: display.slice(9, 13), stateTrace: display.slice(13, 17), retries, repeatedT, acceptedAdvances,
      minT: display[20], maxT: display[21],
      numericHealth: { allFinite: nonfiniteFields.length === 0,
        originDirectionFinite: values.slice(0, 6).every(Number.isFinite),
        argumentRangeFinite: values.slice(20, 22).every(Number.isFinite),
        stateFinite: values.slice(6, 17).every(Number.isFinite), nonfiniteFields },
      status: { steps, sampleIndex: sample - 1, terminationClass,
        termination: ['notObserved', 'earlyMiss', 'initialHit', 'toleranceHit', 'bracketHit', 'intervalExit', 'budgetExhausted'][terminationClass] } };
  });
  return { packets, performanceAccepted: false, qualityAccepted: false,
    limits: 'Raw f32 words preserve signed zero; last accepted state excludes terminal proposals. No timing or stationarity proof.' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 4 || process.argv[2] === process.argv[3]) throw Error('Usage: SOURCE.airspc NEW.airspc');
  const { builder } = await loadRayTransport('specular');
  writeFileSync(process.argv[3], observedSolarRootArgumentsCapture(readFileSync(process.argv[2]), builder.functionRange), { flag: 'wx' });
}
