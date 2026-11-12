import test from 'node:test';
import assert from 'node:assert/strict';
import {wgslCallCost} from '../tools/wgsl-call-cost.mjs';

test('counts repeated and diamond callsites without losing multiplicity', () => {
  const r = wgslCallCost('fn leaf(){} fn a(){leaf();leaf();} fn b(){leaf();} fn main(){a();b();a();} fn unused(){}', 'main');
  assert.equal(r.declaredFunctions, 5); assert.equal(r.reachableFunctions, 4);
  assert.equal(r.expandedFunctionInstances, '9');
  assert.deepEqual(Object.fromEntries(r.calls.map(c => [c.name, c.instances])), {leaf: '5', a: '2', b: '1', main: '1'});
});
test('comments are not calls; loops and branches remain syntactic not dynamic', () => {
  const r = wgslCallCost('/* fn bogus() { */ fn leaf(){} fn main(){ // leaf();\n for(var i=0;i<100;i++){leaf();} if(true){leaf();}else{leaf();}}', 'main');
  assert.equal(r.expandedFunctionInstances, '4');
});
test('malformed, duplicate, missing and recursive reachable graphs reject', () => {
  for (const source of ['fn main(){main();}', 'fn main(){a();} fn a(){main();}', 'fn main(){} fn main(){}', 'fn other(){}', 'fn main(){']) assert.throws(() => wgslCallCost(source, 'main'));
});
