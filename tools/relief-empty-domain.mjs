// Explicit captured-source experiment, not a renderer feature or certificate.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { transformDryStageCapture } from './dry-specular-capture.mjs';

const pins = new Set([
  '3034546d99c6162cc706614db77acdac041b7fbc26f6a3141a7079cd09e00859',
  '5354b9912c6897d5142152bc2bd9b8e7a01faea11fc76c66b3260939230f336f',
  'c72709de61d354eedd70f015393a5535e57b81eb3db4fb82f7c2f7f071124c1f',
]);
function once(source, before, after) {
  if (source.split(before).length !== 2) throw Error(`Empty-domain anchor changed: ${before}`);
  return source.replace(before, after);
}
function editFunction(source, range, name, edit) {
  const fn = range(source, name);
  return source.slice(0, fn.start) + edit(fn.text) + source.slice(fn.end);
}

export function emptyDomainSource(source, range) {
  if (typeof source !== 'string' || !pins.has(createHash('sha256').update(source).digest('hex'))) {
    throw Error('Audited empty-domain source required');
  }
  let out = source;
  for (const name of ['globalReliefPointLocalTrace', 'pointFusionLocalTrace']) {
    out = editFunction(out, range, name, fn => once(fn,
      '  return vec3f((max(abs(derivative.x), abs(derivative.y)) * 1.001 + 0.0001 * rdLen) / rdLen, reach, 1.0);',
      `  let bound = (max(abs(derivative.x), abs(derivative.y)) * 1.001 + 0.0001 * rdLen) / rdLen;
  var tag = 1.0;
  // Pure actor rectangle only. The margins are experimental, not a portable proof.
  if (globalRelief[0] == 3.0 && d == u32(globalRelief[15])
    && uGravityBodyRadius() >= 1.0e6 && uGravityBodyRadius() <= 1.0e7
    && abs(uCameraHeight()) <= 12000.0 && all(abs(pos - uCamPos()) < vec3f(10000.0))
    && rdLen > 1.0e-12 && rdLen < 1.0e6 && reach > 0.0 && reach < 1.0e8
    && radialRate.x > 1.0e-4 * rdLen) {
    let clearance = globalReliefRadialAltitude(pos) - heights.y - 0.25;
    if (clearance > 0.0) { tag = -clearance; }
  }
  return vec3f(bound, reach, tag);`));
  }
  return editFunction(out, range, 'intersectGlobalReliefDistance', fn => {
    let root = once(fn, 'if (trace.w < 0.5) {', 'if (trace.w >= 0.0 && trace.w < 0.5) {');
    root = once(root,
      '    let stepT = min(abs(f) / rate * factor, trace.z / rdLen);',
      `    let domainEnd = min(t + trace.z / rdLen, tExit);
    let emptyDomain = !retryConservative && trace.w < 0.0
      && -trace.w > max(0.05, abs(domainEnd) * 1.0e-6);
    let stepT = select(min(abs(f) / rate * factor, trace.z / rdLen), trace.z / rdLen, emptyDomain);`);
    root = once(root, '    let fNext = nextTrace.x;', `    let fNext = nextTrace.x;
    // Retry from the unchanged state even when overrelaxation is disabled.
    if (emptyDomain && !(fNext > max(0.05, abs(tNext) * 1.0e-6))) {
      retryConservative = true;
      continue;
    }`);
    return once(root, 'if (!retryConservative && GLOBAL_RELIEF_OVERRELAX > 1.0',
      'if (!emptyDomain && !retryConservative && GLOBAL_RELIEF_OVERRELAX > 1.0');
  });
}

export function emptyDomainCapture(bytes, range) {
  return transformDryStageCapture(bytes, (source, id) =>
    ['specularExpand', 'specularLighting', 'specularSolarLighting'].includes(id)
      ? emptyDomainSource(source, range) : source);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 4 || process.argv[2] === process.argv[3]) throw Error('Usage: SOURCE.airspc NEW.airspc');
  const { builder } = await loadRayTransport('specular');
  writeFileSync(process.argv[3], emptyDomainCapture(readFileSync(process.argv[2]), builder.functionRange), { flag: 'wx' });
}
