import test from 'node:test';
import assert from 'node:assert/strict';
import {createAtmosphereBudgetHDR} from '../tools/helpers/atmosphere-budget-hdr.mjs';

test('quadrature owner compares delivered budgeted source against explicit reuse only',()=>{
  const calls=[],api={build(source,budget,options){calls.push({source,budget,options});return source+(options?.reuseQuadrature?'-reused':'-budgeted');}};
  const host={window:{EngineAtmosphereQueryBudget:api}};
  const owner=createAtmosphereBudgetHDR({save:()=>{},reuseQuadrature:true});owner.install(host);
  assert.equal(host.window.EngineAtmosphereQueryBudget.build('source',1e-4),'source-reused');
  assert.deepEqual(calls,[{source:'source',budget:1e-4,options:undefined},{source:'source',budget:1e-4,options:{reuseQuadrature:true}}]);
  assert.throws(()=>host.window.EngineAtmosphereQueryBudget.build('changed',1e-4),/immutable/);
  // Canonical is itself bounded; do not mistake its QA compilation for a second candidate.
  owner.pipeline({}, {label:'qa-canonical-atmosphere'});
});
test('quadrature request refuses an old builder that silently ignores the new option',()=>{
  const host={window:{EngineAtmosphereQueryBudget:{build:()=> 'same'}}};
  createAtmosphereBudgetHDR({save:()=>{},reuseQuadrature:true}).install(host);
  assert.throws(()=>host.window.EngineAtmosphereQueryBudget.build('source',1e-4),/implement/);
  assert.throws(()=>createAtmosphereBudgetHDR({save:()=>{},reuseQuadrature:1}));
});
