import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {getRocketEvidenceMode} from '../tools/helpers/rocket-evidence-modes.mjs';

test('mode table preserves every historical archive directory, run key and pinned revision',()=>{
  for(const mode of [undefined,'--view-sweep','--terrain-counters','--primary-parent','--primary-root-audit','--root-continuation',
    '--root-residual','--root-context','--root-retry','--primary-tail','--primary-tail-single']){
    const config=getRocketEvidenceMode(mode),manifest=JSON.parse(readFileSync(new URL('../docs/evidence/'+config.directory+'/manifest.json',import.meta.url)));
    assert.deepEqual(config.runs.map(r=>r[0]),Object.keys(manifest.runs));
    for(const [name,,revision]of config.runs){
      if(revision===null)assert.equal(manifest.runs[name],null);else assert.ok(manifest.runs[name].startsWith(revision));
    }
    assert.equal(config.reason,mode===undefined?'Both paired candidates fail a full-frame P95 gate; browser 3 FPS unresolved'
      :'Attribution/candidate qualification only; browser 3 FPS unresolved');
    // Older archives used narrower wording before the shared reason existed.
    assert.match(manifest.promotion.reason,/browser 3 FPS unresolved$/);assert.equal(manifest.promotion.approved,false);
  }
});
test('unknown modes fail closed and callers cannot mutate shared mode configuration',()=>{
  for(const input of [null,'../x','--missing',{},[],7])assert.throws(()=>getRocketEvidenceMode(input),/Unknown/);
  const c=getRocketEvidenceMode('--primary-tail-diagnostics');assert.equal(c.runs.length,3);
  assert.throws(()=>{c.directory='changed';});assert.throws(()=>c.runs.push([]));assert.throws(()=>{c.runs[0][0]='changed';});
});
