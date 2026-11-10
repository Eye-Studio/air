import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {restorePreSunlessHostSource} from './sunless-source-history.mjs';
const sha=s=>createHash('sha256').update(s).digest('hex');

/** Historical manifest authentication only; never a runtime policy override. */
export function restorePreRgbRuntimeManifest(input) {
  let source=restorePreSunlessHostSource(input);
  if(!source.includes('Runtime RGB atmosphere source policy missing'))return source;
  assert.equal(sha(source),'b3235cd567e56079419625e57c49ee5c7c60c8202f49b0afcc6ba3743de8678e','Unreviewed RGB runtime manifest');
  source=source.replace('    const stellarProvider = {...ray,stellarSourceRevision:',
    '    return {...ray,stellarSourceRevision:')
    .replace("    if (typeof window.EngineAtmosphereTransport?.createProvider !== 'function')\n      throw Error('Runtime RGB atmosphere source policy missing');\n    return window.EngineAtmosphereTransport.createProvider(stellarProvider);\n",'');
  assert.equal(sha(source),'435e17ca683d4a94a5b34281035d7ce8de3e887ab507ededb6f1d97a53834faa');
  return source;
}
