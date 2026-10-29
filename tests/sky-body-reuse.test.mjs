import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildSkyBodyReuseFixture } from '../tools/sky-body-reuse-fixture.mjs';
import { restoreSkyBodyReuseHistory } from './helpers/sky-body-reuse-history.mjs';

const { ray, manifest, builder } = await loadRayTransport('direct');

test('historical projection reverses only the exact reviewed call and keeps original hashes',()=>{
  const source=ray.createRaySkyWGSL();
  const restored=restoreSkyBodyReuseHistory(source);
  assert.doesNotMatch(restored,/integrateAtmosphereSegment\(rd,bodyBlockRay,false\)/);
  assert.throws(()=>restoreSkyBodyReuseHistory(source.replace('rd, bodyBlockRay, false','rd, bodyBlockRay + 1.0, false')),/exact reviewed/);
  assert.throws(()=>restoreSkyBodyReuseHistory(source+source),/exact reviewed/);
});

test('sky reuses its exact nearest-body root without changing atmospheric quadrature', () => {
  const sky = builder.functionRange(ray.createRaySkyWGSL(),'getSkyColorInternal').text;
  assert.equal(sky.split('intersectGravityBody(').length-1,1);
  assert.match(sky,/integrateAtmosphereSegment\(rd, bodyBlockRay, false\)/);
  assert.match(sky,/bodyBlockRay = intersectGravityBody\(uCamPos\(\) \+ localUp \* SURFACE_RAY_BIAS, rd\)/);
  const atmosphere = ray.createRayAtmosphereWGSL();
  assert.match(atmosphere,/pathEnd = min\(pathEnd, maxDist\)/);
  assert.match(atmosphere,/for \(var i = 0; i < 12;/);
  assert.match(atmosphere,/for \(var i = 0; i < 4;/);
  assert.match(builder.functionRange(sky+'\n'+atmosphere,'integrateAtmosphereSegment').text,
    /if \(traceBody\) \{/);
});

test('resolved clamp and original trace have identical finite path/sample positions', () => {
  for (const start of [0,.001,100,100000]) for (const end of [-1,0,1,50000,200000]) {
    for (const root of [-1,-0,0,.001,1,50,100000,1e12]) {
      let oldEnd=end;
      if(end<=start) continue;
      if(root>0)oldEnd=Math.min(oldEnd,root);
      const newEnd=root>0?Math.min(end,root):end;
      const oldPath=Math.max(oldEnd-start,0),newPath=Math.max(newEnd-start,0);
      assert.equal(newPath,oldPath);
      for(let i=0;i<12;i++)assert.equal(start+newPath*((i+.5)/12),start+oldPath*((i+.5)/12));
    }
  }
});

test('numeric GPU fixture retains canonical atmosphere/sky and a missing-clip negative control', async () => {
  const good=await buildSkyBodyReuseFixture(),bad=await buildSkyBodyReuseFixture({omitClip:true});
  assert.ok(good.source.includes(ray.createRayAtmosphereWGSL()));
  assert.ok(good.source.includes(ray.createRaySkyWGSL()));
  assert.equal(good.cases.length,38);
  assert.notEqual(bad.source,good.source);
  assert.deepEqual(bad.cases,good.cases);
  assert.match(good.source,/atomicAdd\(&calls\[side\], 1u\)/);
});

test('actual default/shared world dry modules and numeric fixture validate through Naga', {
  skip:!process.env.AIR_WGSL_VALIDATOR,
},async()=>{
  const validate=(name,source)=>{
    const r=spawnSync(process.env.AIR_WGSL_VALIDATOR,[],{input:source,encoding:'utf8',timeout:30000});
    assert.equal(r.status,0,name+': '+(r.error||r.stderr));
  };
  for(const pass of ['direct','glass','specular','atmosphere']) {
    validate(pass,manifest.buildRayPassWGSL(ray,pass,{maxSpheres:32,worldGeometry:true,
      primaryWater:false,globalRelief:true,cloudTransport:false}));
  }
  validate('numeric', (await buildSkyBodyReuseFixture()).source);
  validate('numeric-negative', (await buildSkyBodyReuseFixture({omitClip:true})).source);
});
