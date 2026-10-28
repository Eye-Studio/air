import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {loadRayTransport} from './ray-transport.mjs';

const frozen=JSON.parse(readFileSync(new URL('../fixtures/solar-energy-history.json',import.meta.url),'utf8'));
const compact=s=>s.replace(/\s+/g,'');
const sha=s=>createHash('sha256').update(compact(s)).digest('hex');
const {builder,ray}=await loadRayTransport('glass');
const units=ray.createSolarUnitsWGSL();
assert.equal(sha(units),frozen.unitsSha,'review changed solar units before altering the historical oracle');
// Undo the independently checked any-hit query only; keep historical solar
// coefficients and their frozen hashes unchanged.
const anyHitQuery='let blocked = select(-1.0, 1.0, gravityBodyOccluded(pos + up * SURFACE_RAY_BIAS, sunDir));';
const distanceQuery='let blocked = intersectGravityBody(pos + up * SURFACE_RAY_BIAS, sunDir);';
const restoreVisibility=source=>source.replace(anyHitQuery,distanceQuery);
const air=restoreVisibility(ray.createRayAtmosphereWGSL());
const visibilityHelpers=[true,false].map(worldGeometry=>compact(builder.functionRange(
  ray.createRayIntersectionsWGSL({worldGeometry}), 'gravityBodyOccluded').text));
const segment=builder.functionRange(air,'integrateAtmosphereSegment').text;
const wrapper=builder.functionRange(air,'integrateAtmosphere').text;
const resolved=builder.functionRange(air,'integrateAtmosphereToResolvedSurface').text;
assert.equal(compact(wrapper),compact(`fn integrateAtmosphere(rd:vec3f,maxDist:f32)->vec4f {
  return integrateAtmosphereSegment(rd,maxDist,true);
}`));
assert.equal(compact(resolved),compact(`fn integrateAtmosphereToResolvedSurface(rd:vec3f,surfaceDist:f32)->vec4f {
  if (!(surfaceDist > 0.0)) { return vec4f(0.0); }
  return integrateAtmosphereSegment(rd,surfaceDist,false);
}`));
// Undo only the independently tested query specialization. Keep the original
// solar-math SHA and every historical transport hash, rather than repinning.
const originalSegment=segment
  .replace('fn integrateAtmosphereSegment(rd: vec3f, maxDist: f32, traceBody: bool)',
    'fn integrateAtmosphere(rd: vec3f, maxDist: f32)')
  .replace('  if (pathEnd <= pathStart) { return vec4f(0.0); }\n','')
  .replace(`  if (traceBody) {
    let bodyHit = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);
    if (bodyHit > 0.0) {
      pathEnd = min(pathEnd, bodyHit);
    }
  }`, `  let bodyHit = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);
  if (bodyHit > 0.0) {
    pathEnd = min(pathEnd, bodyHit);
  }`);
assert.equal(sha(originalSegment),frozen.functions.integrateAtmosphere.currentSha,'segment specialization must preserve pinned solar math');
const segmentReplacements=[[compact(wrapper),''],[compact(resolved),''],[compact(segment),compact(originalSegment)]];
function restoreSegments(source){
  let result=compact(restoreVisibility(source)).replace(compact(anyHitQuery),compact(distanceQuery));
  for(const helper of visibilityHelpers){
    assert.ok(result.split(helper).length<=2,'duplicate exact any-hit helper');
    result=result.replace(helper,'');
  }
  for(const [current,previous] of segmentReplacements){
    assert.ok(result.split(current).length<=2,'duplicate solar segment fragment');
    result=result.replace(current,previous);
  }
  return result;
}
const replacements=[];
for(const [name,source] of [['opticalDepthToSun',air],
  ['integrateAtmosphere',originalSegment],['sunAtmosphereColor',ray.createRayAmbientWGSL()]]){
  const fn=builder.functionRange(source,name).text;
  assert.equal(sha(fn),frozen.functions[name].currentSha,`review changed solar function ${name}`);
  replacements.push([compact(fn),compact(frozen.functions[name].before)]);
}
replacements.push([compact(units.slice(0,units.indexOf('const SOLAR_DIFFUSE_PER_UNIT'))),'']);
for(const declaration of units.matchAll(/const SOLAR_\w+[^;]*;/g))replacements.push([compact(declaration[0]),'']);
for(const name of ['solarDiffuseRadianceScale','solarIrradiance'])
  replacements.push([compact(builder.functionRange(units,name).text),'']);

/** Restore only reviewed solar math for the independent old emitter oracle. */
export function restoreSolarEnergyHistory(source) {
  let result=restoreSegments(source);
  for(const [current,previous] of replacements){
    assert.ok(result.split(current).length<=2,'duplicate solar history fragment');
    result=result.replace(current,previous);
  }
  return result
    .replaceAll('outCol=outCol+hit.color*sunColor*sunDiff*sunShadow*solarDiffuseRadianceScale(u.sunDirIntensity.w);',
      'outCol=outCol+hit.color*sunColor*sunDiff*sunShadow*u.sunDirIntensity.w*0.06;')
    .replaceAll('letdirect=h.color*sunColor*sunDiff*sunVisible*solarDiffuseRadianceScale(u.sunDirIntensity.w);',
      'letdirect=h.color*sunColor*sunDiff*sunVisible*u.sunDirIntensity.w*0.055;');
}
