// Diagnostic colors only. No ordinary renderer registration or timing acceptance.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { transformDryStageCapture } from './dry-specular-capture.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';

const solarPin = 'c72709de61d354eedd70f015393a5535e57b81eb3db4fb82f7c2f7f071124c1f';
const composePin = 'd337a1ca19d61f34a7cc6b1c739e8fb093e97031134a72842b1429f335717d57';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
function half(word) {
  const exponent = word >> 10 & 31, fraction = word & 1023;
  return (word & 32768 ? -1 : 1) * (exponent === 31 ? (fraction ? NaN : Infinity)
    : exponent ? (1 + fraction / 1024) * 2 ** (exponent - 15) : fraction * 2 ** -24);
}
function counterExtent(bytes, width, height) {
  if (!Buffer.isBuffer(bytes) || !Number.isInteger(width) || !Number.isInteger(height)
    || width < 1 || height < 1 || width * height > 16_777_216 || bytes.length !== width * height * 8) throw Error('Exact bounded counter extent required');
}
function once(source, before, after) {
  if (source.split(before).length !== 2) throw Error('Solar counter source anchor changed');
  return source.replace(before, after);
}
function edit(source, range, name, transform) {
  const fn = range(source, name);
  return source.slice(0, fn.start) + transform(fn.text) + source.slice(fn.end);
}
export function solarReliefCounterSource(source, range) {
  if (typeof source !== 'string' || hash(source) !== solarPin) throw Error('Audited Solar source required');
  let out = edit(source, range, 'intersectGlobalReliefDistance', root => {
    let body = once(root, '  let miss = -1.0;',
      '  solarRootCalls += 1u;\n  solarCurrentSteps = 0u;\n  let miss = -1.0;');
    return once(body, 'for (var i = 0; i < stepLimit; i = i + 1) {',
      `for (var i = 0; i < stepLimit; i = i + 1) {
    solarTotalSteps += 1u;
    solarCurrentSteps += 1u;
    solarMaxSteps = max(solarMaxSteps, solarCurrentSteps);`);
  });
  out = edit(out, range, 'specularMain', entry => {
    let body = once(entry, '  let leaf = specularStageRecords[recordIndex].leaf;',
      `  solarTotalSteps = 0u; solarRootCalls = 0u; solarMaxSteps = 0u; solarCurrentSteps = 0u;
  let leaf = specularStageRecords[recordIndex].leaf;`);
    return once(body, '  specularStageRecords[recordIndex].leaf.color = specularSolarLight(leaf, false);',
      `  specularStageRecords[recordIndex].leaf.color = specularSolarLight(leaf, false);
  specularStageRecords[recordIndex].pad = f32(solarTotalSteps);
  specularStageRecords[recordIndex].atmosphereDist = f32(solarRootCalls | (solarMaxSteps << 11u));`);
  });
  return out + '\nvar<private> solarTotalSteps: u32;\nvar<private> solarRootCalls: u32;\nvar<private> solarMaxSteps: u32;\nvar<private> solarCurrentSteps: u32;\n';
}
export function solarReliefCounterCapture(bytes, range) {
  const transformed = transformDryStageCapture(bytes, (code, id) => {
    if (id === 'specularSolarLighting') return solarReliefCounterSource(code, range);
    if (id !== 'specularCompose') return code;
    if (hash(code) !== composePin) throw Error('Audited Compose source required');
    return once(code, '  textureStore(fxTemp, pixel, vec4f(color, packAtmosphereDistance(atmosphereDist)));',
      `  let steps = u32(specularStageRecords[recordIndex].pad);
  let packed = select(0u, u32(specularStageRecords[recordIndex].atmosphereDist),
    specularStageRecords[recordIndex].isSpecular > 0.5 && specularStageRecords[recordIndex].base.applyReflection > 0.5);
  textureStore(fxTemp, pixel, vec4f(f32(steps & 2047u), f32(steps >> 11u),
    f32(packed & 2047u), f32(packed >> 11u)));`);
  });
  const size = transformed.readUInt32LE(8), meta = JSON.parse(transformed.subarray(16, 16 + size));
  meta.qaDiagnostic = { kind: 'dry-solar-relief-counts-v1', sourceSha256: hash(bytes),
    channels: ['stepsLow11', 'stepsHigh', 'rootCalls', 'maximumStepsPerRoot'],
    limits: 'Diagnostic Solar stage only; counter bounds require validation, never quality or timing evidence.' };
  const json = Buffer.from(JSON.stringify(meta)), header = Buffer.from(transformed.subarray(0, 16));
  header.writeUInt32LE(json.length, 8);
  return Buffer.concat([header, json, transformed.subarray(16 + size)]);
}

export function solarReliefScopeCapture(bytes, range) {
  const transformed = transformDryStageCapture(bytes, (code, id) => {
    if (id === 'specularCompose') {
      if (hash(code) !== composePin) throw Error('Audited Compose source required');
      return once(code, '  textureStore(fxTemp, pixel, vec4f(color, packAtmosphereDistance(atmosphereDist)));',
        `  let publishEnabled = specularStageRecords[recordIndex].isSpecular > 0.5 && specularStageRecords[recordIndex].base.applyReflection > 0.5;
  let ab = u32(specularStageRecords[recordIndex].pad);
  let cd = select(0u, u32(specularStageRecords[recordIndex].atmosphereDist), publishEnabled);
  var diagnostic = vec4f(f32(ab & 4095u), f32(ab >> 12u), f32(cd & 4095u), f32(cd >> 12u));
  if (publishEnabled && specularStageRecords[recordIndex].pad < 0.0) { diagnostic = vec4f(-1.0); }
  textureStore(fxTemp, pixel, diagnostic);`);
    }
    if (id !== 'specularSolarLighting') return code;
    if (hash(code) !== solarPin) throw Error('Audited Solar source required');
    let out = edit(code, range, 'intersectGlobalReliefDistance', fn => once(fn,
      'for (var i = 0; i < stepLimit; i = i + 1) {',
      'for (var i = 0; i < stepLimit; i = i + 1) {\n    solarScopeSteps[solarScope] += 1u;'));
    out = edit(out, range, 'getSkyColorInternal', fn => {
      let body = once(fn,
        '  let bodyBlockRay = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);',
        `  solarScope = 1u;
  let bodyBlockRay = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);
  solarScope = 0u;`);
      return once(body,
        '    let sunViewOd = opticalDepthToSun(uCamPos() + localUp * SURFACE_RAY_BIAS, sunDir, atmosphereRadiusForSun, scaleHeightForSun);',
        `    solarScope = 2u;
    let sunViewOd = opticalDepthToSun(uCamPos() + localUp * SURFACE_RAY_BIAS, sunDir, atmosphereRadiusForSun, scaleHeightForSun);
    solarScope = 0u;`);
    });
    out = edit(out, range, 'integrateAtmosphereSegment', fn => once(fn,
      '    let odSun = opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight);',
      `    solarScope = 3u;
    let odSun = opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight);
    solarScope = 0u;`));
    out = edit(out, range, 'specularMain', fn => {
      let body = once(fn, '  let leaf = specularStageRecords[recordIndex].leaf;',
        '  solarScopeSteps = vec4u(0u); solarScope = 0u;\n  let leaf = specularStageRecords[recordIndex].leaf;');
      return once(body, '  specularStageRecords[recordIndex].leaf.color = specularSolarLight(leaf, false);',
        `  specularStageRecords[recordIndex].leaf.color = specularSolarLight(leaf, false);
  if (any(solarScopeSteps > vec4u(2048u))) {
    specularStageRecords[recordIndex].pad = -1.0;
    specularStageRecords[recordIndex].atmosphereDist = -1.0;
  } else {
    specularStageRecords[recordIndex].pad = f32(solarScopeSteps.x | (solarScopeSteps.y << 12u));
    specularStageRecords[recordIndex].atmosphereDist = f32(solarScopeSteps.z | (solarScopeSteps.w << 12u));
  }`);
    });
    return out + '\nvar<private> solarScopeSteps: vec4u;\nvar<private> solarScope: u32;\n';
  });
  const size = transformed.readUInt32LE(8), meta = JSON.parse(transformed.subarray(16, 16 + size));
  meta.qaDiagnostic = { kind: 'dry-solar-relief-scope-steps-v1', sourceSha256: hash(bytes),
    channels: ['other', 'skyBodyView', 'cameraSunOpticalDepth', 'volumeSunOpticalDepth'],
    maximumExactStepsPerScope: 2048, overflowSentinel: -1 };
  const json = Buffer.from(JSON.stringify(meta)), header = Buffer.from(transformed.subarray(0, 16));
  header.writeUInt32LE(json.length, 8);
  return Buffer.concat([header, json, transformed.subarray(16 + size)]);
}

export function analyzeSolarReliefCounters(bytes, width, height) {
  counterExtent(bytes, width, height);
  let totalSteps = 0, rootCalls = 0, activePixels = 0, maxSteps = 0, maxCalls = 0, maxTotalSteps = 0;
  for (let offset = 0; offset < bytes.length; offset += 8) {
    const [lo, hi, calls, maximum] = [0, 2, 4, 6].map(k => half(bytes.readUInt16LE(offset + k)));
    const steps = hi * 2048 + lo;
    if (![lo, hi, calls, maximum].every(Number.isInteger) || lo < 0 || lo > 2047 || hi < 0 || hi > 2047
      || calls < 0 || calls > 2047 || maximum < 0 || maximum > 1024 || steps > calls * maximum
      || maximum > steps || calls === 0 && (steps !== 0 || maximum !== 0)) throw Error(`Invalid Solar counter pixel ${offset / 8}`);
    if (calls) activePixels++;
    totalSteps += steps; rootCalls += calls; maxSteps = Math.max(maxSteps, maximum);
    maxCalls = Math.max(maxCalls, calls); maxTotalSteps = Math.max(maxTotalSteps, steps);
  }
  return { kind: 'dry-solar-relief-counts-v1', width, height, totalSteps, rootCalls,
    activePixels, maxSteps, maxCalls, maxTotalSteps, sha256: hash(bytes),
    limits: 'Solar root calls only; early misses are included. No field/cohort counts, image or timing acceptance.' };
}
export function analyzeSolarScopeCounters(bytes, width, height, reference = null) {
  counterExtent(bytes, width, height);
  if (reference !== null) analyzeSolarReliefCounters(reference, width, height);
  const totals = [0, 0, 0, 0], maxima = [0, 0, 0, 0];
  let activePixels = 0;
  for (let offset = 0; offset < bytes.length; offset += 8) {
    const v = [0, 2, 4, 6].map(k => half(bytes.readUInt16LE(offset + k)));
    if (v.some(x => !Number.isInteger(x) || x < 0 || x > 2048)) throw Error(`Invalid or overflowed scope counter pixel ${offset / 8}`);
    const total = v.reduce((a, b) => a + b, 0);
    if (reference !== null && total !== half(reference.readUInt16LE(offset)) + 2048 * half(reference.readUInt16LE(offset + 2))) {
      throw Error(`Solar scope/reference step mismatch at pixel ${offset / 8}`);
    }
    if (total) activePixels++;
    v.forEach((x, i) => { totals[i] += x; maxima[i] = Math.max(maxima[i], x); });
  }
  return { kind: 'dry-solar-relief-scope-steps-v1', width, height,
    channels: ['other', 'skyBodyView', 'cameraSunOpticalDepth', 'volumeSunOpticalDepth'],
    totals, maxima, activePixels, totalSteps: totals.reduce((a, b) => a + b, 0),
    perPixelReferenceMatched: reference !== null, sha256: hash(bytes),
    limits: 'Instrumented root iterations only; early misses omitted, not field cost or FPS.' };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === '--analyze-scopes') {
    if (![6, 7].includes(process.argv.length)) throw Error('Usage: --analyze-scopes FILE WIDTH HEIGHT [REFERENCE]');
    console.log(JSON.stringify(analyzeSolarScopeCounters(readFileSync(process.argv[3]), Number(process.argv[4]), Number(process.argv[5]),
      process.argv[6] ? readFileSync(process.argv[6]) : null)));
  } else if (process.argv[2] === '--analyze') {
    if (process.argv.length !== 6) throw Error('Usage: --analyze FILE.rgba16float WIDTH HEIGHT');
    console.log(JSON.stringify(analyzeSolarReliefCounters(readFileSync(process.argv[3]), Number(process.argv[4]), Number(process.argv[5]))));
  } else {
    if (![4, 5].includes(process.argv.length) || process.argv.length === 5 && process.argv[4] !== '--scopes'
      || process.argv[2] === process.argv[3]) throw Error('Usage: SOURCE.airspc NEW.airspc [--scopes]');
    const { builder } = await loadRayTransport('specular');
    const build = process.argv[4] === '--scopes' ? solarReliefScopeCapture : solarReliefCounterCapture;
    writeFileSync(process.argv[3], build(readFileSync(process.argv[2]), builder.functionRange), { flag: 'wx' });
  }
}
