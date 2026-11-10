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
