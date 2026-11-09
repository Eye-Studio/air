import {createDiffuseSkyFieldBakeWGSL, createDiffuseSkyFieldConsumerWGSL} from './diffuse-sky-field.mjs';

/** The canonical constant Rayleigh/Mie coefficient factors out of the view
 * integral. Preserve the exact integration loops; store the smooth integral
 * and evaluate the narrow phase lobe analytically at the queried direction.
 */
function factorSource(canonical, functionRange) {
  if (typeof functionRange !== 'function') throw TypeError('Canonical function selector required');
  const fn = functionRange(canonical, 'integrateAtmosphereSegmentAt').text;
  const start = fn.indexOf('  let betaR = '), end = fn.indexOf('\n  let stepLen = ', start);
  if (start < 0 || end <= start) throw Error('Canonical atmosphere coefficient block changed');
  const block = fn.slice(start, end);
  const coefficient = '      let scatterCoeff = betaR * phaseR + betaM * phaseM;';
  if (fn.split(coefficient).length !== 2 || !block.includes('let phaseR =') || !block.includes('let phaseM ='))
    throw Error('Canonical atmosphere phase factor changed');
  const free = fn.replace('fn integrateAtmosphereSegmentAt(', 'fn integratePhaseFreeAtmosphereSegmentAt(')
    .replace(coefficient, '      let scatterCoeff = vec3f(1.0);');
  const phase = `fn diffuseSkyPhaseCoefficient(rd:vec3f)->vec3f {
  let sunDir = normalize(u.sunDirIntensity.xyz);
${block}
  return betaR * phaseR + betaM * phaseM;
}`;
  return {free, phase};
}

export function createPhaseFactoredSkyBakeWGSL({canonical, functionRange, selectStageModuleSource}) {
  const {free} = factorSource(canonical, functionRange);
  const range = functionRange(canonical, 'getDiffuseSkyColorAt');
  const call = 'integrateAtmosphereSegmentAt(origin, rd, -1.0, true).rgb';
  if (range.text.split(call).length !== 2) throw Error('Canonical point-sky call changed');
  const rewritten = canonical.replace(range.text, range.text.replace(call, 'integratePhaseFreeAtmosphereSegmentAt(origin, rd, -1.0, true).rgb'));
  return createDiffuseSkyFieldBakeWGSL({canonical:rewritten+'\n'+free, selectStageModuleSource});
}

export function createPhaseFactoredSkyConsumerWGSL({canonical, functionRange, selectStageModuleSource, entryPoint='indirectMain'}) {
  const {phase} = factorSource(canonical, functionRange);
  const code = createDiffuseSkyFieldConsumerWGSL({canonical, selectStageModuleSource, entryPoint});
  const call = 'return diffuseSkyFieldSample(diffuseSkyFieldTexture, rd, diffuseSkyFieldDomain.east.xyz,\n    diffuseSkyFieldDomain.up.xyz, diffuseSkyFieldDomain.north.xyz);';
  if (code.split(call).length !== 2) throw Error('Guarded sky field sample changed');
  return selectStageModuleSource(code.replace(call, call.replace(';',' * diffuseSkyPhaseCoefficient(rd);'))+'\n'+phase, entryPoint);
}
