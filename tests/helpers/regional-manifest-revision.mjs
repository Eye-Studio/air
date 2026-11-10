import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {restorePreSunlessHostSource} from './sunless-source-history.mjs';
const sha=s=>createHash('sha256').update(s).digest('hex');
// Historical source authentication only. No generated hash or old GPU receipt
// is advanced by registering the new, independently qualified capability.
export function restorePreRegionalManifest(source){
  source=source.replaceAll('\r\n','\n');
  const before='97210fe758bce76056566782d113ac4b5b0d75fe51b5ecc62f92b1f0d9b3f9d6';
  if(sha(source)===before)return source;
  assert.equal(sha(source),'435e17ca683d4a94a5b34281035d7ce8de3e887ab507ededb6f1d97a53834faa',
    'Unreviewed regional manifest');
  assert.equal(source.split("'overview-v1', 'regional-v1'").length,4);
  source=source.replaceAll("'overview-v1', 'regional-v1'","'overview-v1'");
  const addition="      : capability === 'regional-v1'\n        ? window.EngineRegionalReliefSource?.specializeRegionalReliefSource\n";
  assert.equal(source.split(addition).length,2);source=source.replace(addition,'');
  assert.equal(sha(source),before,'Exact pre-regional manifest bytes');return source;
}

export function restorePreRegionalLoader(source){
  source=restorePreSunlessHostSource(source);
  const before='1efcb4f06b4d4ba1ed58f54fa8e01e498a631ef1dc9a951e07c832b1634aa8fa';
  if(sha(source)===before)return source;
  assert.equal(sha(source),'55dbf93a1ace823c8dc62b6399ff3b4a344122e0748189d2d3afd439c7963a34',
    'Unreviewed regional loader');
  const addition="  (await import(pathToFileURL(resolve(root, 'shaders/webgpu/regional-relief-registration.mjs'))))\n    .registerRegionalReliefSource(context.window);\n";
  assert.equal(source.split(addition).length,2);source=source.replace(addition,'');
  assert.equal(sha(source),before,'Exact pre-regional loader bytes');return source;
}
