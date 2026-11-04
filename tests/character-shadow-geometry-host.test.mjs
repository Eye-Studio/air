import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
const begin = app.indexOf('function shouldUseCharacterShadowGeometry(');
const end = app.indexOf('function createSceneScope()', begin);
assert.ok(begin >= 0 && end > begin);
const policy = vm.runInNewContext(`${app.slice(begin,end)}; shouldUseCharacterShadowGeometry`, { URLSearchParams });

test('geometry-only host demand is strict loopback opt-in, never a public default', () => {
  for(const hostname of ['localhost','127.0.0.1','[::1]']) {
    assert.equal(policy({hostname,search:'?framePerf=1&characterShadowGeometry=1'}),true);
    for(const search of ['', '?characterShadowGeometry=1', '?framePerf=0&characterShadowGeometry=1',
      '?framePerf=1&characterShadowGeometry=0','?framePerf=1&characterShadowGeometry=1&characterShadowGeometry=1',
      '?framePerf=1&framePerf=1&characterShadowGeometry=1']) assert.equal(policy({hostname,search}),false);
  }
  for(const hostname of ['airengine.tech','192.168.2.80','localhost.evil.test']) {
    assert.equal(policy({hostname,search:'?framePerf=1&characterShadowGeometry=1'}),false);
  }
});

test('character system retains separate lazy generic and geometry packet owners', () => {
  const source = readFileSync(new URL('../engine/character/index.js', import.meta.url), 'utf8');
  const start = source.indexOf('    buildShadowBvh(');
  const finish = source.indexOf('    getSkinGpuInput()',start);
  assert.ok(start >= 0 && finish > start);
  const calls=[]; const positions={},indices={},model={};
  const factory=name=>(p,i)=>{assert.equal(p,positions);assert.equal(i,indices);calls.push(`${name}:create`);
    return { refit(...args){assert.deepEqual(args,[positions,uvs,model]);calls.push(`${name}:refit`);return name;},
      refitPositions(...args){assert.deepEqual(args,[positions,model]);calls.push(`${name}:positions`);return name;} };};
  const uvs={};
  const make = new Function('createCharacterShadowBvh','createCharacterShadowGeometryBvh','positions','indices','uvs','modelMatrix',
    `let shadowBvh=null,shadowGeometryBvh=null; return {${source.slice(start,finish)}};`);
  const api=make(factory('generic'),factory('geometry'),positions,indices,uvs,model);
  assert.equal(api.buildShadowBvh(),'generic');
  assert.equal(api.buildShadowBvh({geometryOnly:true}),'geometry');
  assert.equal(api.buildShadowBvh({geometryOnly:true}),'geometry');
  assert.equal(api.buildShadowBvh(),'generic');
  assert.deepEqual(calls,['generic:create','generic:refit','geometry:create','geometry:positions','geometry:positions','generic:refit']);
  assert.throws(()=>api.buildShadowBvh({geometryOnly:1}),TypeError);
  assert.match(source,/getShadowGpuInput\(\) \{\s*shadowBvh \?\?= createCharacterShadowBvh/);
});
