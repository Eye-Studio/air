import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizeFrameProfiles} from '../native/tools/summarize-frame-profile.mjs';
test('profile summary separates exact labels and aggregates window medians, not FPS',()=>{
  const line=(label,n,values)=>`[info] frame-profile CPU ${label} n=${n} stages median-ms=${JSON.stringify(values)}\r\n`;
  const report=summarizeFrameProfiles('unrelated\n'+line('scene warming=false revision=1',120,[1,2,3,4,5,6])
    +line('scene warming=false revision=1',60,[3,4,5,6,7,8])+line('scene warming=true revision=1',120,[99,99,99,99,99,99]));
  assert.equal(report.groups.length,2);const [ready,warming]=report.groups;
  assert.equal(ready.windowCount,2);assert.equal(ready.framesRepresented,180);
  assert.deepEqual(ready.fields.character,{medianOfWindowMediansMs:3,minWindowMedianMs:2,maxWindowMedianMs:4});
  assert.equal(warming.fields.character.medianOfWindowMediansMs,99);
  assert.match(report.scope,/not raw frame percentiles/);assert.equal(report.fps,undefined);
});
test('profile summary rejects malformed records instead of quietly dropping bad samples',()=>{
  for(const value of [null,'','frame-profile CPU broken','frame-profile CPU x n=0 s median-ms=[1,2,3,4,5,6]',
    'frame-profile GPU x n=120 s median-ms=[1,2]','frame-profile CPU x n=120 s median-ms=[-1,2,3,4,5,6]',
    'frame-profile CPU x n=120 s median-ms=[null,2,3,4,5,6]'])assert.throws(()=>summarizeFrameProfiles(value));
});
