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
const replacements=[];
for(const [name,source] of [['opticalDepthToSun',ray.createRayAtmosphereWGSL()],
  ['integrateAtmosphere',ray.createRayAtmosphereWGSL()],['sunAtmosphereColor',ray.createRayAmbientWGSL()]]){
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
  let result=compact(source);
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
