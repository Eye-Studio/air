import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const d=JSON.parse(readFileSync(new URL('../docs/evidence/fenced-browser-burst-20261116.json',import.meta.url),'utf8'));
test('completed visible diagnostic retains its actual cohort and does not become a game FPS claim',()=>{
  assert.equal(d.frames,240);assert.equal(d.gpuFrame.count,120);
  assert.match(d.cohort,/no per-frame timestamp archive/);
  assert.equal(d.gpuPassTruncated,false);assert.equal(d.gpuCapability.available,true);
  assert.equal(d.context.renderWidth,788);assert.equal(d.context.renderHeight,559);
  for(const row of [d.gpuFrame,...Object.values(d.gpuPasses),d.cpuTotal,d.cpuCharacter,d.cpuPacket,d.cpuShadowBvh]){
    assert.equal(row.count,120);assert.ok(Number.isFinite(row.median)&&row.median>=0);
    assert.ok(Number.isFinite(row.p95)&&row.p95>=row.median);
  }
  for(const key of ['gameFpsAccepted','performanceImprovementAccepted','imageEquivalenceAccepted'])assert.equal(d[key],false);
});
test('measured primary bottleneck is Specular, not isolated terrain component admission',()=>{
  const entries=Object.entries(d.gpuPasses).sort((a,b)=>b[1].median-a[1].median);
  assert.equal(entries[0][0],'specular-tiled-light-transport');
  assert.equal(entries[1][0],'pro-atmosphere');
  assert.equal(d.gpuFrame.median,39.3216);
  assert.ok(entries[0][1].median/d.gpuFrame.median>.4);
  assert.equal(d.counters.fgSkipCount,0);assert.equal(d.counters.uploadBusyCount,0);
});
