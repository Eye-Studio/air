import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {restorePrePointSkyHost} from './point-sky-host-revision.mjs';
const sha=text=>createHash('sha256').update(text).digest('hex');
// Historical source authentication only, not retroactive runtime qualification.
export function restorePreSkyIndirectHost(source){
  source=restorePrePointSkyHost(source);
  const before='4c810ba22a0b1aed61c429e2955a40ae9165cf32191764a4af2690617c8f099c';
  if(sha(source)===before)return source;
  assert.equal(sha(source),'b9c644128e722ddcc558f5ab0579724b9bcaf973f28c6020a8afe5099727ae44','Unreviewed sky indirect host');
  for(const addition of [
    '        attempt(() => proPipelines.discardSkyIndirect?.(encoder));\n',
    '        proPipelines.discardSkyIndirect?.(encoder);\n',
    '          await proPipelines.disposeSkyIndirect?.();\n',
    '            skyIndirect: frame.skyIndirectInput && window.EngineSkyIndirect.matchesFrame(frame.skyIndirectInput,uniformData,view)\n              ? frame.skyIndirectInput : null,\n',
    '      prepareSkyIndirect(qualification) { return proPipelines.prepareSkyIndirect(qualification); },\n      getSkyIndirectStatus() { return proPipelines.getSkyIndirectStatus(); },\n',
    "        proPipelines.afterSkyIndirectSubmit?.(encoder).catch(error => {\n          if (!disposed) console.error('Sky indirect retirement failed:', error);\n        });\n",
  ]){assert.equal(source.split(addition).length,2);source=source.replace(addition,'');}
  const current='catch (error) { proPipelines.discardSkyIndirect?.(encoder); targets.abortAerialComparison';
  assert.equal(source.split(current).length,2);source=source.replace(current,'catch (error) { targets.abortAerialComparison');
  assert.equal(sha(source),before);return source;
}
