import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {findResearchGates} from '../tools/research-gate-preflight.mjs';
const ledger=readFileSync(new URL('../docs/history/renderer-decisions-before-adaptive-2026-11-01.md',import.meta.url),'utf8');

test('real ledger exposes both recovered closed gates before new work',()=>{
  for(const [query,reference]of [['native cache','native-cache-current-audit-2026-10-31.md'],
    ['glass solar','glass-solar-scene-validation-2026-10-30.md']]){
    const result=findResearchGates(ledger,query);
    const hit=result.hits.find(h=>h.references.includes(reference));assert.ok(hit);
    assert.match(hit.decision,/CLOSED/);
    assert.ok(ledger.split(/\r?\n/)[hit.line-1].includes(hit.candidate));
  }
});

test('preserves evidence and rejection without promoting or executing anything',()=>{
  const result=findResearchGates('| Native cache | 10ms | CLOSED/no gain | old.md |','CACHE native');
  assert.equal(result.total,1);assert.equal(result.hits[0].decision,'CLOSED/no gain');
  assert.ok(Object.isFrozen(result)&&Object.isFrozen(result.hits)&&Object.isFrozen(result.hits[0]));
  assert.throws(()=>findResearchGates('',''));
  assert.throws(()=>findResearchGates('','an'));
  assert.throws(()=>findResearchGates('','a'.repeat(161)));
  assert.throws(()=>findResearchGates('x'.repeat(2_000_001),'cache'));
  assert.equal(findResearchGates('| cache | malformed |','cache').total,0);
  assert.equal(findResearchGates('| cache | 1 | CLOSED | old.md |','unmatched').total,0);
});

test('bounds output without silently hiding the number of matches',()=>{
  const text=Array(20).fill('| cache | 1 | CLOSED | old.md |').join('\n');
  const result=findResearchGates(text,'cache');
  assert.equal(result.total,20);assert.equal(result.hits.length,12);assert.equal(result.truncated,true);
});
