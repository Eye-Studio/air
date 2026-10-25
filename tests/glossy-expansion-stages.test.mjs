import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {loadRayTransport} from './helpers/ray-transport.mjs';

const {builder,result:graph,manifest,ray}=await loadRayTransport('glossy');
const main=file=>builder.functionRange(graph.files[`glossy-${file}.wgsl`],'glossyMain').text;

test('primary reflection tracing and water expansion have independent call sites',()=>{
  for(const name of ['center','rays']) {
    const shader=graph.files[`glossy-${name}.wgsl`];
    assert.match(shader,/fn glossyTraceSample\(/);
    assert.doesNotMatch(shader,/fn glossyExpandSample\(/);
    assert.equal((builder.functionRange(shader,'glossyTraceSample').text.match(/traceScene\(/g)||[]).length,1);
  }
  const expansion=graph.files['glossy-expand.wgsl'];
  assert.doesNotMatch(builder.functionRange(expansion,'glossyExpandSample').text,/\btraceScene\(/);
  assert.doesNotMatch(manifest.buildGlossyTransportWGSL(ray,{maxSpheres:32}).files['glossy-expand.wgsl'],/\btraceScene\(/);
  assert.match(expansion,/traceWaterSecondaryGeometry\(pos, direction, inWater\)/);
  assert.doesNotMatch(expansion,/fn glossyStageExpand\(/);
  assert.match(main('expand'),/glossyExpandSample\(origin, sample.sampleDir, sample.useApprox, sample.baseWeight, sample.hit\)/);
});

test('offsets and expansion store only their owned sample after bounds/eligibility',()=>{
  const rays=main('rays'),expand=main('expand');
  assert.match(rays,/let i = i32\(gid.z\) \+ 1;/);
  assert.match(rays,/if \(i >= i32\(glossyStageRecords\[recordIndex\].rayCount\)\)/);
  assert.match(rays,/glossyStageRecords\[recordIndex\].samples\[i\] = sample;/);
  assert.match(expand,/gid.z >= 6u \|\| gid.z >= u32\(glossyStageRecords\[recordIndex\].rayCount\)/);
  assert.match(expand,/glossyStageRecords\[recordIndex\].samples\[gid.z\] = glossyExpandSample/);
  for(const entry of [rays,expand]) {
    assert.doesNotMatch(entry,/glossyStageRecords\[recordIndex\]\s*=/);
    assert.doesNotMatch(entry,/var \w+: GlossyContinuationPixel/);
    assert.ok(entry.indexOf('arrayLength(&glossyStageRecords)')<entry.indexOf('.base.applyReflection'));
  }
  assert.match(main('center'),/samples\[0\] = continuation.samples\[0\]/);
  for(const name of ['rayCount','centerHitDist','centerIsEmissive','blurAmount']) {
    assert.match(main('center'),new RegExp(`glossyStageRecords\\[recordIndex\\].${name} = continuation.${name}`));
  }
});

test('production graph and descriptors admit every phase with exact Z dependency order',()=>{
  const stages=Array.from(manifest.GLOSSY_TRANSPORT_STAGES,s=>[s.id,s.workgroupsZ]);
  assert.deepEqual(stages,[['glossyPrepare',1],['glossyCenter',1],['glossyRays',5],
    ['glossyExpand',6],['glossyLighting',12],['glossyCompose',1]]);
  const transport=manifest.buildGlossyTransportWGSL(ray,{maxSpheres:32});
  assert.equal(transport.manifest.bytesPerPixel,5344);
  assert.deepEqual(Object.keys(transport.files),Array.from(manifest.GLOSSY_TRANSPORT_STAGES,s=>s.file));
});

test('fused runtime control preserves required tile markers and serial query policy',async()=>{
  const {builder:selector}=await loadRayTransport('glass');
  const {source}=await loadRayTransport('glossy');
  const html=readFileSync(new URL('./glossy-expansion-runtime.html',import.meta.url),'utf8');
  const start=html.indexOf('function install(arm) {'),end=html.indexOf('\nconst html=',start);
  assert.ok(start>=0&&end>start);
  const scope={window:{EngineGlassTransportBuilder:selector},document:{addEventListener(){}}};
  vm.runInNewContext(html.slice(start,end)+'\ninstall("fused");',scope);
  scope.window.EngineGlossyTransportBuilder=builder;
  const raw=scope.window.EngineGlossyTransportBuilder.generateGlossyContinuations(source);
  const tiled=builder.createTiledGlossyTransport(raw);
  for(const phase of ['center','rays']) {
    assert.doesNotMatch(selector.functionRange(tiled.files[`glossy-${phase}.wgsl`],'glossyMain').text,/glossyTraceSample/);
  }
  const expand=tiled.files['glossy-expand.wgsl'];
  assert.match(expand,/if \(gid.z != 0u\) \{ return; \}/);
  assert.ok(expand.includes(builder.functionRange(graph.helpersWGSL,'glossyStageExpand').text));
});
