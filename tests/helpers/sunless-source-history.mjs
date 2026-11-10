import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const sha = source => createHash('sha256').update(source).digest('hex');
const revisions = [
  ['be6c27f148521162dbc84b65e90af78010b3f402fcb9dcab652d73e8564ca052', 'ea01e33ba31360b730f0691e5a1131df26ef35c5a8dd4810a84bd1b1eb98116f', 'native'],
  ['a0bc499758bc6e9c45b17427087e8d975fbcb36be14168ee5f677df2c4b0f352', 'f2055a9f49046b52afda2a9704f1a9a907c64fb0be2088993211706932879947', 'browser'],
  ['402fe6296577e372faee906a3b92c01fdae250f8847830840f21eb48fa067b6e', '55dbf93a1ace823c8dc62b6399ff3b4a344122e0748189d2d3afd439c7963a34', 'test'],
  ['635057a81e90a13cc07a44de8a90483b0bea5694e6b91e1a822f28ff7efa3b7c', 'b3235cd567e56079419625e57c49ee5c7c60c8202f49b0afcc6ba3743de8678e', 'manifest'],
];

/** Exact host inverse for immutable old receipts, never a runtime override. */
export function restorePreSunlessHostSource(input) {
  let source = input.toString().replaceAll('\r\n', '\n');
  if (source.includes('registerGlobalSupportStep')) {
    const remove = text => { assert.equal(source.split(text).length, 2, 'Unreviewed global support host source'); source = source.replace(text, ''); };
    const native = source.includes('function hostSourceParams(params)');
    const spaced = native || source.includes('registerGlobalSupportStep(context.window)');
    remove(`import {${spaced ? ' ' : ''}registerGlobalSupportStep${spaced ? ' ' : ''}} from '../../shaders/webgpu/global-support-step.mjs';\n`);
    remove(native ? 'registerGlobalSupportStep(ctx.window);\n' : spaced
      ? '  registerGlobalSupportStep(context.window);\n' : 'registerGlobalSupportStep(window);\n');
    if (native) {
      remove(` *   --relief-source-capability single-point-v3 --point-sample-fusion
 *     Isolated dry-clear relief profile only; requires a nondefault --out-dir.
 *     --no-global-support-step retains the prior fused root step for comparison.
`);
      remove('  globalSupportStep: false,\n');
      remove(`    if (arg === '--point-sample-fusion') { pointSampleFusionExport = true; continue; }
    if (arg === '--no-global-support-step') { globalSupportStepExport = false; continue; }
    if (arg === '--relief-source-capability' || arg.startsWith('--relief-source-capability=')) {
      reliefSourceExport = arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : argv[++i];
      if (reliefSourceExport !== 'single-point-v3') throw Error('Isolated relief source requires single-point-v3');
      continue;
    }
`);
      remove('let reliefSourceExport = null;\nlet pointSampleFusionExport = false;\nlet globalSupportStepExport = true;\n');
      remove(`if ((reliefSourceExport || pointSampleFusionExport || !globalSupportStepExport)
    && (!process.argv.slice(2).some(arg => arg === '--out-dir' || arg === '--output-dir' || arg.startsWith('--out-dir='))
      || directoryKey(outDir) === directoryKey(join(nativeDir, 'shaders', 'generated'))))
  throw Error('Relief source export requires an isolated --out-dir');
if (pointSampleFusionExport && !reliefSourceExport) throw Error('Point sample fusion requires single-point-v3 relief source');

function hostSourceParams(params) {
  const isolatedRelief = reliefSourceExport && params.globalRelief === true && params.primaryWater === false;
  return { ...params,
    ...(isolatedRelief ? { reliefSourceCapability: reliefSourceExport, cloudTransport: false,
      pointSampleFusion: pointSampleFusionExport } : {}),
    globalSupportStep: Boolean(isolatedRelief && pointSampleFusionExport && globalSupportStepExport),
  };
}
`);
      source = source.replace('  const params = hostSourceParams(profile.params);', '  const params = { ...profile.params };');
    }
    assert.ok(revisions.slice(0, 3).some(([after]) => after === sha(source)), 'Unreviewed global support host source');
  }
  if (source.includes('Shared global support step policy missing')) {
    assert.equal(sha(source), 'b6133674045d591beca0175203f52fe02755a1c8d2d709d259a325bc356e04d0',
      'Unreviewed global support host source');
    const validation = `    if (params?.globalSupportStep !== undefined && typeof params.globalSupportStep !== 'boolean') {
      throw TypeError('Global support step must be boolean');
    }
    if (params?.globalSupportStep === true && (params.pointSampleFusion !== true
        || params.reliefSourceCapability !== 'single-point-v3')) {
      throw TypeError('Global support step requires fused single-point-v3 relief');
    }
`;
    const policy = `    // Apply once to final modules, never to continuation-generator inputs.
    if (params?.globalSupportStep !== true || !fused.includes('fn intersectGlobalReliefDistance(')) return fused;
    const step = window.EngineGlobalSupportStep?.useGlobalSupportStep;
    if (typeof step !== 'function') throw Error('Shared global support step policy missing');
    return step(fused, range);`;
    assert.equal(source.split(validation).length, 2); assert.equal(source.split(policy).length, 2);
    source = source.replace(validation, '').replace(policy, '    return fused;');
    source = source.replace('    let fused = fuse(source, range, { parentElision: params.pointParentElision !== false });',
      '    const fused = fuse(source, range, { parentElision: params.pointParentElision !== false });');
    source = source.replace(`    if (file === 'specular-expand.wgsl' && params.regionalParentElision !== false) {
      const elide = window.EnginePointSampleFusion?.elideRegionalCoarseParent;
      if (typeof elide !== 'function') throw Error('Shared regional parent elision generator missing');
      fused = elide(fused, range);
    }
    return fused;`, `    if (file !== 'specular-expand.wgsl' || params.regionalParentElision === false) return fused;
    const elide = window.EnginePointSampleFusion?.elideRegionalCoarseParent;
    if (typeof elide !== 'function') throw Error('Shared regional parent elision generator missing');
    return elide(fused, range);`);
    assert.equal(sha(source), '635057a81e90a13cc07a44de8a90483b0bea5694e6b91e1a822f28ff7efa3b7c',
      'Exact pre-global-support manifest restoration');
  }
  if (!/registerSunlessAtmosphere|Runtime atmosphere source demand policy missing/.test(source)) return source;
  const revision = revisions.find(([after]) => after === sha(source));
  assert.ok(revision, 'Unreviewed sunless host source');
  const remove = text => { assert.equal(source.split(text).length, 2); source = source.replace(text, ''); };
  if (revision[2] === 'manifest') {
    remove("    if (typeof window.EngineSunlessAtmosphere?.createProvider !== 'function')\n      throw Error('Runtime atmosphere source demand policy missing');\n");
    source = source.replace('return window.EngineSunlessAtmosphere.createProvider(window.EngineAtmosphereTransport.createProvider(stellarProvider));',
      'return window.EngineAtmosphereTransport.createProvider(stellarProvider);');
  } else {
    const spaced = revision[2] !== 'browser';
    remove(`import {${spaced ? ' ' : ''}registerSunlessAtmosphere${spaced ? ' ' : ''}} from '../../shaders/webgpu/sunless-atmosphere.mjs';\n`);
    remove(revision[2] === 'test' ? '  registerSunlessAtmosphere(context.window);\n'
      : `registerSunlessAtmosphere(${revision[2] === 'native' ? 'ctx.window' : 'window'});\n`);
  }
  assert.equal(sha(source), revision[1], 'Exact pre-sunless host restoration');
  return source;
}

/** Callers must still authenticate the original whole-output WGSL pins. */
export function restorePreSunlessAtmosphereWGSL(input) {
  const guard = `    var odSun = -1.0;
    // A zero source cannot scatter; the ordered view-extinction loop still runs.
    if (solarIrradiance(u.sunDirIntensity.w) > 0.0) {
      odSun = opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight);
    }`;
  const source = input.toString().replaceAll('\r\n', '\n').replaceAll(guard,
    '    let odSun = opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight);');
  assert.ok(!source.includes('A zero source cannot scatter;'), 'Unreviewed sunless WGSL contract');
  return source;
}
