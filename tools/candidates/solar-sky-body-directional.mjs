import { applySolarComposedERPSource } from './solar-composed-erp.mjs';

const FILE = 'specular-solar-lighting.wgsl';
const ORIGINAL = Object.freeze({
  getSkyColorInternal: 0x8fd33308,
  specularSolarLight: 0x06276d98,
  globalReliefField: 0x59e9b086,
  globalReliefPointLocalTrace: 0x4a256062,
  globalReliefTraceSample: 0xca82fedf,
  intersectGlobalReliefDistance: 0xb3525c92,
  intersectGravityBodyDistanceHit: 0x3e6a122c,
  intersectGravityBody: 0xd540cb76,
});
const CLONES = Object.freeze({
  parentERPDirectionalTrace: 0xbae7d505,
  globalReliefPointLocalTrace: 0xce791548,
  globalReliefTraceSample: 0xbf21c50d,
  intersectGlobalReliefDistance: 0xb3525c92,
  intersectGravityBodyDistanceHit: 0x3e6a122c,
  intersectGravityBody: 0xd540cb76,
});
const BODY_CALL = '  let bodyBlockRay = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);';
const namespace = name => 'solarSkyBody_' + name;
function pinned(source, name, hash, range) {
  const r = range(source, name), token = `fn ${name}(`;
  if (!r || !Number.isInteger(r.start) || !Number.isInteger(r.end)
      || r.start < 0 || r.end <= r.start || r.end > source.length
      || source.slice(r.start, r.end) !== r.text || !r.text.startsWith(token)
      || source.indexOf(token) !== r.start || source.indexOf(token, r.start + 1) !== -1) {
    throw Error('Sky body directional range drift: ' + name);
  }
  let value = 2166136261;
  for (const c of r.text) value = Math.imul(value ^ c.charCodeAt(0), 16777619) >>> 0;
  if (value !== hash) throw Error('Sky body directional source drift: ' + name);
  return r;
}

/** Validate the exact canonical Solar caller and geometry dependencies. */
export function validateSolarSkyBodyDirectionalSource(source, range) {
  if (typeof source !== 'string' || source.length > 2 * 1024 * 1024 || typeof range !== 'function'
      || /\bsolarSkyBody/.test(source)) throw TypeError('Unmodified Solar source required');
  let sky;
  for (const [name, hash] of Object.entries(ORIGINAL)) {
    const r = pinned(source, name, hash, range);
    if (name === 'getSkyColorInternal') sky = r;
  }
  if (sky.text.split(BODY_CALL).length !== 2) throw Error('Sky body directional caller anchor drift');
  return sky;
}

/** Tools-only camera-body redirection. Original Sun/OD/field/body functions stay
 * unchanged; composed empirical bounds are not a portable f32 certificate.
 */
export function applySolarSkyBodyDirectionalSource(source, range) {
  const sky = validateSolarSkyBodyDirectionalSource(source, range);
  const composed = applySolarComposedERPSource(source, range);
  const cloned = [];
  for (const [name, hash] of Object.entries(CLONES)) {
    let text = pinned(composed, name, hash, range).text;
    for (const dependency of Object.keys(CLONES)) {
      text = text.replace(new RegExp(`\\b${dependency}(?=\\s*\\()`, 'g'), namespace(dependency));
    }
    cloned.push(text);
  }
  const changedSky = sky.text.replace(BODY_CALL,
    BODY_CALL.replace('intersectGravityBody(', namespace('intersectGravityBody') + '('));
  return source.slice(0, sky.start) + changedSky + source.slice(sky.end) + '\n\n' + cloned.join('\n\n') + '\n';
}

export function applySolarSkyBodyDirectionalGraph(graph, range) {
  if (graph?.manifest?.entryPoint !== 'specularMain' || graph.manifest.primaryWater !== false
      || graph.manifest.recordType !== 'SpecularCompactPixel' || typeof graph?.files?.[FILE] !== 'string') {
    throw TypeError('Dry SpecularSolarLighting graph required');
  }
  return { ...graph, files: { ...graph.files, [FILE]: applySolarSkyBodyDirectionalSource(graph.files[FILE], range) } };
}
