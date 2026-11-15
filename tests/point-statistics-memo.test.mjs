import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { memoizePointStatistics } from '../tools/research/point-statistics-memo.mjs';
import { createPointStatisticsMemoProbe } from '../tools/helpers/point-statistics-memo-probe.mjs';

const h = await loadRayTransport('direct');
const selector = h.window.EngineWgslModuleSelector;
const source = h.manifest.buildRayPassWGSL(h.manifest.createRuntimeRaySourceProvider(h.ray), 'atmosphere', {
  maxSpheres:32, worldGeometry:true, orbitalGeometry:false, globalRelief:true,
  primaryWater:false, cloudTransport:false, reliefSourceCapability:'point-pair-v3-v4',
});
const changed = memoizePointStatistics(source, selector);

test('memo preserves the exact reduction and all geometry/ray arithmetic outside it', () => {
  const name = 'globalReliefPointLocalTrace';
  const original = selector.functionRange(source, name).text;
  const candidate = selector.functionRange(changed, name).text;
  const begin = original.indexOf('  var dx = vec2f(1e30, -1e30);');
  const end = original.indexOf('  // Bilinear derivatives', begin);
  assert.ok(candidate.includes(original.slice(begin, end)));
  assert.equal(candidate.slice(0, candidate.indexOf('  let pointStatsMemoCurrent')), original.slice(0, begin));
  assert.equal(candidate.slice(candidate.indexOf('  // Bilinear derivatives')), original.slice(end));
  for (const fn of ['intersectGlobalReliefDistance', 'globalReliefTraceSample', 'globalReliefField',
    'opticalDepthToSun', 'integrateAtmosphereSegment']) {
    assert.equal(selector.functionRange(changed, fn).text, selector.functionRange(source, fn).text);
  }
  assert.match(candidate, /vec3u\(d, first.x, first.y\)/);
  assert.match(candidate, /!pointStatsMemoValid \|\| any\(pointStatsMemoKey != pointStatsMemoCurrent\)/);
  assert.equal((changed.match(/var<private> pointStatsMemo/g) ?? []).length, 5);
  assert.equal((changed.match(/@binding\(/g) ?? []).length, (source.match(/@binding\(/g) ?? []).length);
});

test('memo refuses mutable storage, namespace collisions and canonical drift', () => {
  assert.throws(() => memoizePointStatistics(changed, selector), /collision/);
  assert.throws(() => memoizePointStatistics(source.replace('var<storage, read> globalRelief',
    'var<storage, read_write> globalRelief'), selector), /Immutable/);
  const range = selector.functionRange(source, 'globalReliefPointLocalTrace');
  assert.throws(() => memoizePointStatistics(source.slice(0, range.start) + range.text.replace('{', '{\n// drift')
    + source.slice(range.end), selector), /drift/);
  assert.throws(() => memoizePointStatistics(source, {...selector,functionRange:()=>({...range,start:0})}), /drift/);
  assert.throws(() => memoizePointStatistics(source+'\n'+range.text, selector), /drift/);
});

const validator = process.env.AIR_WGSL_VALIDATOR || 'native/target/debug/wgsl-validate.exe';
test('full selected point-pair atmosphere memo module passes Naga', {skip:!existsSync(validator)}, () => {
  const selected = selector.selectStageModuleSource(changed, 'atmosphereMain');
  assert.match(selected, /pointStatsMemoValid/);
  const result = spawnSync(validator, [], {input:selected,encoding:'utf8',windowsHide:true,timeout:30000});
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr+result.stdout);
  assert.match(result.stdout,/PASS Naga/);
});

test('ordered QA probe separates invocation-private counters from untimed exact outputs', {skip:!existsSync(validator)}, () => {
  for (const instrument of [false,true]) {
    const probe=createPointStatisticsMemoProbe(source,selector,{instrument});
    assert.equal(probe.instrumented,instrument);
    assert.equal(probe.inputWords,8);assert.equal(probe.outputWords,8);
    for(const code of [probe.canonical,probe.cached]) {
      assert.match(code,/let offset = gid.x \* count \* 2u/);
      assert.match(code,/globalReliefPointLocalTrace\(u32\(p.w\), p.xyz, ray.xyz, ray.w\)/);
      const result=spawnSync(validator,[],{input:code,encoding:'utf8',windowsHide:true,timeout:30000});
      assert.ifError(result.error);assert.equal(result.status,0,result.stderr+result.stdout);
    }
    if(instrument) {
      assert.match(probe.cached,/pointStatsProbeHits \+= 1u/);
      assert.match(probe.cached,/pointStatsProbeMisses \+= 1u/);
    } else assert.doesNotMatch(probe.cached,/pointStatsProbeHits|pointStatsProbeMisses/);
  }
  assert.throws(()=>createPointStatisticsMemoProbe(source,selector,{instrument:1}),/boolean/);
});

test('root QA executes the complete canonical global-relief marcher with unchanged bounds', {skip:!existsSync(validator)},()=>{
  const probe=createPointStatisticsMemoProbe(source,selector,{queryMode:'roots',instrument:true});
  for(const code of [probe.canonical,probe.cached]) {
    assert.match(code,/intersectGlobalReliefDistance\(p.xyz, ray.xyz, 0.01, ray.w\)/);
    assert.equal(selector.functionRange(code,'intersectGlobalReliefDistance').text,
      selector.functionRange(source,'intersectGlobalReliefDistance').text);
    const result=spawnSync(validator,[],{input:code,encoding:'utf8',windowsHide:true,timeout:30000});
    assert.ifError(result.error);assert.equal(result.status,0,result.stderr+result.stdout);
  }
  assert.throws(()=>createPointStatisticsMemoProbe(source,selector,{queryMode:'unknown'}),/query mode/);
});
