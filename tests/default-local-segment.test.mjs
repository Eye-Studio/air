import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {boundDefaultLocalRelief} from '../tools/research/default-local-segment.mjs';

const h = await loadRayTransport('direct');
const options = {functionRange:h.builder.functionRange};
const params = {maxSpheres:32,worldGeometry:true,orbitalGeometry:false,
  primaryWater:false,cloudTransport:false,globalRelief:true,proPrimarySkyMiss:true};
const validator = process.env.AIR_WGSL_VALIDATOR || fileURLToPath(new URL(
  '../native/target/debug/wgsl-validate' + (process.platform==='win32'?'.exe':''),import.meta.url));
for (const lineLighting of [false,true]) {
  const graph = h.manifest.buildDirectTransportWGSL(h.manifest.createRuntimeRaySourceProvider(h.ray),
    {...params,lineLighting});
  const before = graph.files['direct-lighting.wgsl'];
  test(`ordinary Direct finite local roots, line=${lineLighting}`, () => {
    const snapshot = JSON.stringify(graph);
    const result = boundDefaultLocalRelief(graph,options);
    assert.equal(JSON.stringify(graph),snapshot);
    assert.equal(result.manifest.bytesPerPixel,16);
    assert.deepEqual(result.manifest.stageOrder,graph.manifest.stageOrder);
    assert.deepEqual(Object.keys(result.files),Object.keys(graph.files));
    for (const [file,source] of Object.entries(graph.files))
      if (file !== 'direct-lighting.wgsl') assert.equal(result.files[file],source);
    const after = result.files['direct-lighting.wgsl'];
    const get = (text,name) => options.functionRange(text,name).text;
    assert.equal(get(after,'intersectGravityBodyDistanceHit'),get(before,'intersectGravityBodyDistanceHit'));
    let restored = get(after,'intersectGlobalReliefDistance')
      .replace('  if (defaultLocalSegmentEnabled && tEnter >= defaultLocalSegmentEnd) { return miss; }\n','')
      .replace('    if (defaultLocalSegmentEnabled && tNext >= defaultLocalSegmentEnd) { return miss; }\n','');
    assert.equal(restored,get(before,'intersectGlobalReliefDistance'));
    const root = get(after,'defaultLocalSegmentRoot');
    assert.ok(root.indexOf('defaultLocalSegmentEnabled = false;') > root.indexOf('intersectGravityBody(ro, rd)'));
    assert.match(root,/defaultLocalSegmentEnabled = false;\s+return root;/);
    for (const name of ['headlampShadow','headlampShadowBlocked',...(lineLighting?['lineLightSampleVisibility']:[])]) {
      const caller = get(after,name);
      assert.ok(caller.includes('distToLight - 0.02)'));
      assert.ok(caller.includes('defaultLocalSegmentRoot('));
      assert.ok(!caller.includes('intersectGravityBody('));
    }
    let recovered = after.slice(0,after.indexOf('\nvar<private> defaultLocalSegmentEnabled: bool;'));
    recovered = recovered.replace(get(after,'intersectGlobalReliefDistance'),get(before,'intersectGlobalReliefDistance'));
    for (const name of ['headlampShadow','headlampShadowBlocked',...(lineLighting?['lineLightSampleVisibility']:[])])
      recovered = recovered.replace(get(after,name),get(before,name));
    assert.equal(recovered,before,'no unrelated WGSL byte may change');
    assert.throws(()=>boundDefaultLocalRelief(result,options));
  });
  test(`ordinary Direct finite local roots Naga, line=${lineLighting}`,
    {skip:existsSync(validator)?false:'Build wgsl-validate or set AIR_WGSL_VALIDATOR'}, () => {
      const source = boundDefaultLocalRelief(graph,options).files['direct-lighting.wgsl'];
      const validation = spawnSync(validator,[],{input:source,encoding:'utf8'});
      assert.equal(validation.status,0,validation.stderr);
    });
  test(`fail closed on marcher or local-call drift, line=${lineLighting}`, () => {
    for (const [from,to] of [
      ['    t = tNext;', '    t = tNext + 0.001;'],
      ['let tExit = min(maxT, shell.y);','let tExit = shell.y;'],
      ['var tNext = min(t + stepT, tExit);','var tNext = t + stepT;'],
      ['tHit = clamp(tHit, tEnter, tExit);','tHit = clamp(tHit, minT, maxT);'],
      ['intersectGlobalReliefDistance(ro, rd, 0.01, 1.0e12)',
        'intersectGlobalReliefDistance(ro, rd, 0.02, 1.0e12)'],
      ['intersectGravityBody(ro, lightDir)', 'intersectGravityBody(ro, -lightDir)'],
    ]) {
      assert.ok(before.includes(from));
      const drift = {...graph,files:{...graph.files,'direct-lighting.wgsl':before.replace(from,to)}};
      assert.throws(()=>boundDefaultLocalRelief(drift,options));
    }
  });
}
test('reject absent relief and non-default graph', () => {
  const make = overrides => h.manifest.buildDirectTransportWGSL(h.ray,{...params,...overrides});
  assert.throws(()=>boundDefaultLocalRelief(make({globalRelief:false}),options));
  assert.throws(()=>boundDefaultLocalRelief(make({primaryWater:true}),options));
  assert.throws(()=>boundDefaultLocalRelief(make({}),{}));
});
