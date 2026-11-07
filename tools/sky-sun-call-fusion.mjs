// Offline source-shape experiment, not query deduplication or runtime policy.
import { createHash } from 'node:crypto';

const sha = text => createHash('sha256').update(text).digest('hex');
const sourcePin = '7955dc48bc46f6749a9206776d4fd4f62a5cb36f00cbd118fd9d7d4ec3c7e7cd';
export const SKY_SUN_CALL_FUSION_MANIFEST = Object.freeze({ qaOnly: true,
  sourceSha256: sourcePin, method: 'One shared camera/volume optical-depth call; separate sunAtmosphereColor call unchanged',
  portableWgslCertificate: false, qualityAccepted: false, performanceAccepted: false, ordinaryAccepted: false });

function once(text, before, after) {
  if (text.split(before).length !== 2) throw Error('Sky Sun fusion anchor drift');
  return text.replace(before, after);
}

export function transformSkySunCallFusion(source, selector) {
  if (typeof source !== 'string' || sha(source) !== sourcePin
      || typeof selector?.functionRange !== 'function' || typeof selector?.selectStageModuleSource !== 'function'
      || typeof selector?.maskStageComments !== 'function') throw Error('Exact current Solar and selector required');
  if (/\b(?:QaSkySun\w*|qaSkySun\w*)\b/.test(selector.maskStageComments(source))) throw Error('Sky Sun namespace collision');
  const get = name => {
    const range = selector.functionRange(source, name);
    if (!range || source.slice(range.start, range.end) !== range.text) throw Error('Sky Sun canonical function range required');
    return range;
  };
  const sky = get('getSkyColorInternal'), volume = get('integrateAtmosphereSegment');
  if (sha(sky.text) !== '5c8a996e31ff7d9bdfd2a5fe5938b3daf99f97accf30d5128bc67c75aa6ce77d'
      || sha(volume.text) !== '8e85e0389aaf27e492ad739923cb568ca7f34a09a209d394c0bf8348014a4804') throw Error('Sky Sun function drift');
  const setupEnd = volume.text.indexOf('  var transView = vec3f(1.0);');
  const reductionStart = volume.text.indexOf('    if (odSun >= 0.0) {');
  const reductionEnd = volume.text.indexOf('\n  }\n  let alpha =');
  if (setupEnd < 0 || reductionStart < 0 || reductionEnd < reductionStart) throw Error('Volume source boundaries changed');
  let setup = volume.text.slice(volume.text.indexOf('{') + 1, setupEnd);
  // This new helper is only the original traceBody=false Sky consumer.
  setup = once(setup, `  if (traceBody) {
    let bodyHit = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);
    if (bodyHit > 0.0) {
      pathEnd = min(pathEnd, bodyHit);
    }
  }
`, '');
  if (setup.split('return vec4f(0.0);').length !== 4) throw Error('Volume admission guards changed');
  setup = setup.replaceAll('return vec4f(0.0);', 'return state;');
  const reduction = volume.text.slice(reductionStart, reductionEnd);
  const helpers = `
struct QaSkySunResult { cameraDepth: f32, atmosphere: vec4f, }
struct QaSkySunVolume {
  enabled: bool, sunDir: vec3f, atmosphereRadius: f32, scaleHeight: f32,
  pathStart: f32, path: f32, stepLen: f32,
  betaR: vec3f, betaM: vec3f, extinction: vec3f, phaseR: f32, phaseM: f32,
}
fn qaSkySunPrepareVolume(rd: vec3f, maxDist: f32) -> QaSkySunVolume {
  var state: QaSkySunVolume;
${setup}
  return QaSkySunVolume(true, sunDir, atmosphereRadius, scaleHeight, pathStart, path, stepLen,
    betaR, betaM, extinction, phaseR, phaseM);
}
fn qaSkySunFused(rd: vec3f, maxDist: f32, cameraOrigin: vec3f, cameraSunDir: vec3f,
    cameraRadius: f32, cameraScaleHeight: f32) -> QaSkySunResult {
  var result: QaSkySunResult;
  var volume: QaSkySunVolume;
  var transView = vec3f(1.0);
  var scatter = vec3f(0.0);
  for (var phase = 0; phase < 13; phase = phase + 1) {
    if (phase == 0) {
      if (!(u.atmosphereParams.z > 0.5)) { continue; }
    } else if (phase == 1) {
      volume = qaSkySunPrepareVolume(rd, maxDist);
      if (!volume.enabled) { break; }
    }
    let pathStart = volume.pathStart; let path = volume.path; let stepLen = volume.stepLen;
    let betaR = volume.betaR; let betaM = volume.betaM;
    let extinction = volume.extinction; let phaseR = volume.phaseR; let phaseM = volume.phaseM;
    var samplePos = cameraOrigin;
    var sunDir = cameraSunDir;
    var atmosphereRadius = cameraRadius;
    var scaleHeight = cameraScaleHeight;
    var density = 0.0;
    var segmentTransmittance = vec3f(1.0);
    if (phase > 0) {
      let i = phase - 1;
      let fi = (f32(i) + 0.5) / 12.0;
      samplePos = uCamPos() + rd * (pathStart + path * fi);
      sunDir = volume.sunDir; atmosphereRadius = volume.atmosphereRadius; scaleHeight = volume.scaleHeight;
      density = atmosphereDensity(samplePos, scaleHeight);
      segmentTransmittance = exp(-extinction * density * stepLen);
    }
    let odSun = opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight);
    if (phase == 0) { result.cameraDepth = odSun; continue; }
${reduction}
  }
  if (volume.enabled) {
    let alpha = 1.0 - clamp(dot(transView, vec3f(0.299, 0.587, 0.114)), 0.0, 1.0);
    result.atmosphere = vec4f(scatter, alpha);
  }
  return result;
}
`;
  let body = once(sky.text, '  var sunViewTransmittance = vec3f(1.0);',
    `  let qaSkySun = qaSkySunFused(rd, bodyBlockRay, uCamPos() + localUp * SURFACE_RAY_BIAS,
    sunDir, atmosphereRadiusForSun, scaleHeightForSun);
  var sunViewTransmittance = vec3f(1.0);`);
  body = once(body, 'opticalDepthToSun(uCamPos() + localUp * SURFACE_RAY_BIAS, sunDir, atmosphereRadiusForSun, scaleHeightForSun)', 'qaSkySun.cameraDepth');
  body = once(body, 'integrateAtmosphereSegment(rd, bodyBlockRay, false)', 'qaSkySun.atmosphere');
  const changed = source.slice(0, sky.start) + body + source.slice(sky.end) + helpers;
  const selected = selector.selectStageModuleSource(changed, 'specularMain');
  const masked = selector.maskStageComments(selected);
  // Preserve sunAtmosphereColor's separate call: only the requested camera
  // and volume call sites are merged (three module calls become two).
  if ((masked.match(/\bopticalDepthToSun\s*\(/g) || []).length !== 3
      || /\bfn integrateAtmosphereSegment\s*\(/.test(masked)) throw Error('Unexpected optical-depth call closure');
  for (const [, name] of masked.matchAll(/\bfn\s+(\w+)\s*\(/g)) {
    if (name !== 'getSkyColorInternal' && !name.startsWith('qaSkySun')
        && selector.functionRange(selected, name).text !== get(name).text) throw Error('Retained Sky Sun function changed');
  }
  return selected;
}
