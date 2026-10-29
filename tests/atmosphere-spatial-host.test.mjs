import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import * as spatial from '../tools/candidates/atmosphere-spatial-layout.mjs';

const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');

test('spatial diagnostic requires local fixed QA, frame profiling and a dry world', () => {
  const start = app.indexOf('  const spatialAtmosphere =');
  const end = app.indexOf(';', start);
  const expression = app.slice(start + '  const spatialAtmosphere ='.length, end);
  const admit = new Function('precisionQA', 'framePerfEnabled', 'location', 'sceneMode',
    'forceWorldGeometry', 'waterBodies', 'forcePrimaryTransmission', 'URLSearchParams', `return ${expression}`);
  for (const [local, perf, scene, water, transmission, expected] of [
    [true,true,'earth',[],false,true], [false,true,'earth',[],false,false],
    [true,false,'earth',[],false,false], [true,true,'lab-room',[],false,false],
    [true,true,'lake',[{}],false,false], [true,true,'earth',[],true,false],
  ]) assert.equal(admit(local,perf,{search:'?cooperativeAtmosphere=1&spatialAtmosphere=1'},scene,
    false,water,transmission,URLSearchParams),expected);
  for (const search of ['', '?cooperativeAtmosphere=1', '?spatialAtmosphere=1']) {
    assert.equal(admit(true,true,{search},'earth',false,[],false,URLSearchParams),false);
  }
  assert.match(app, /await import\('\.\.\/\.\.\/tools\/candidates\/atmosphere-spatial-layout\.mjs'\);\s*if \(sceneClosed\) return;/);
});

test('manifest produces the exact tested spatial module while ordinary emission stays identical', async () => {
  const { ray, manifest, window } = await loadRayTransport('direct');
  const params = { maxSpheres:32,worldGeometry:true,primaryWater:false,globalRelief:true,
    cloudTransport:false,cooperativeAtmosphere:true };
  const ordinary = manifest.buildRayPassWGSL(ray,'atmosphere',params);
  window.EngineAtmosphereSpatialLayout = spatial;
  assert.equal(manifest.buildRayPassWGSL(ray,'atmosphere',{...params,spatialAtmosphere:true}),
    spatial.transformAtmosphereSpatialLayout(ordinary));
  assert.equal(manifest.buildRayPassWGSL(ray,'atmosphere',params),ordinary);
  assert.equal(manifest.buildRayPassWGSL(ray,'atmosphere',{...params,spatialAtmosphere:false}),ordinary);
  delete window.EngineAtmosphereSpatialLayout;
  assert.throws(()=>manifest.buildRayPassWGSL(ray,'atmosphere',{...params,spatialAtmosphere:true}),/owner missing/);
  for (const value of [1,null,'yes']) assert.throws(()=>manifest.buildRayPassWGSL(ray,'atmosphere',
    {...params,spatialAtmosphere:value}),/must be boolean/);
  assert.throws(()=>manifest.buildRayPassWGSL(ray,'atmosphere',
    {...params,spatialAtmosphere:true,cooperativeAtmosphere:false}),/requires cooperative/);
});

test('pipeline and frame-target contracts use the same explicit spatial layout flag', () => {
  const rhi=readFileSync(new URL('../rhi/webgpu.js',import.meta.url),'utf8');
  const pipelines=readFileSync(new URL('../rhi/webgpu-pro-pipelines.js',import.meta.url),'utf8');
  const targets=readFileSync(new URL('../rhi/webgpu-frame-targets.js',import.meta.url),'utf8');
  for(const source of [rhi,pipelines]){
    assert.match(source,/spatialAtmosphere = false/);
    assert.match(source,/typeof spatialAtmosphere !== 'boolean'/);
    assert.match(source,/spatialAtmosphere && !cooperativeAtmosphere/);
  }
  assert.match(pipelines,/spatialAtmosphere: spatialAtmosphere && passId !== 'atmosphereClouds'/);
  const start=targets.indexOf("if (passId === 'atmosphere' && proPipelines.cooperativeAtmosphere)");
  const end=targets.indexOf('pass.end();',start);
  assert.ok(start>0&&end>start);
  const block=targets.slice(start,end);
  const calls=[];
  for(const flag of [false,true]){
    const run=new Function('passId','proPipelines','window','viewWidth','viewHeight','device','pass',block);
    const legacy=(...args)=>(calls.push(['ordinary',...args]),{groupsX:3,groupsY:4,groupsZ:1});
    const alternate=(...args)=>(calls.push(['spatial',...args]),{groupsX:1,groupsY:4,groupsZ:1});
    run('atmosphere',{cooperativeAtmosphere:true,spatialAtmosphere:flag},
      {EngineShaderChunks:{webgpuRay:{getAtmosphereCooperativeDispatch:legacy}},EngineAtmosphereSpatialLayout:{getAtmosphereSpatialDispatch:alternate}},
      17,3,{limits:{maxComputeWorkgroupsPerDimension:65535}}, {dispatchWorkgroups(...args){calls.push(args);}});
  }
  assert.deepEqual(calls,[['ordinary',17,3,65535],[3,4,1],['spatial',17,3,65535],[1,4,1]]);
});
