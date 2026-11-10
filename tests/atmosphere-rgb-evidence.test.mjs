import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {buildRgbAtmosphereFixture,rgbAtmosphereCases,rgbAtmosphereReference} from '../tools/atmosphere-rgb-gpu.mjs';

const archive=await readFile(new URL('../docs/evidence/atmosphere-rgb-20261110/gpu.zip',import.meta.url));
assert.equal(createHash('sha256').update(archive).digest('hex'),'c67774e101f3a8c81dd7009c43a608f457ce79dd57b37d19d37eb7cad0a1611e');
const files=unzipSync(archive),read=name=>{assert.ok(files[name],name);return Buffer.from(files[name]);};

test('actual scalar and cooperative GPU results reproduce spectral Beer and source closed form',async()=>{
  const owner=JSON.parse(read('owner.json'));assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  const values={};
  for(const kind of ['scalar','cooperative']) {
    const fixture=await buildRgbAtmosphereFixture(kind),prefix='probe/'+kind+'/';
    const report=JSON.parse(read(prefix+'report.json'));
    assert.deepEqual(report.errors,[]);assert.deepEqual(report.expected,rgbAtmosphereCases.flatMap(rgbAtmosphereReference));
    for(const [name,source]of [['current',fixture.source],['scalar-opacity-control',fixture.mutant]]) {
      assert.equal(read(prefix+name+'.wgsl').toString(),source);
      const bytes=read(prefix+name+'.bin');assert.equal(bytes.length,16*16*4);
      const plane=Array.from(new Float32Array(bytes.buffer,bytes.byteOffset,256));
      assert.deepEqual(plane,report.planes[name].values);
      assert.equal(fixture.compare(plane),name==='current');
      if(name==='current')values[kind]=plane;
    }
  }
  for(let i=0;i<256;i++)assert.ok(Math.abs(values.scalar[i]-values.cooperative[i])<=2e-6+Math.abs(values.scalar[i])*3e-5);
});

test('reference has independent color, transparent, dark-source and blocked-source witnesses',()=>{
  const row=rgbAtmosphereReference({path:100000,density:1,air:1,power:36,blocked:0});
  assert.ok(row[4]>row[5]&&row[5]>row[6]);
  const luma=.299*row[4]+.587*row[5]+.114*row[6];assert.ok(luma/row[6]>8);
  for(const c of rgbAtmosphereCases.filter(c=>!c.air||!c.density||!c.path)) {
    const r=rgbAtmosphereReference(c);assert.deepEqual(r.slice(0,3),[0,0,0]);assert.deepEqual(r.slice(4,7),[1,1,1]);
  }
  for(const c of rgbAtmosphereCases.filter(c=>!c.power||c.blocked)) {
    const r=rgbAtmosphereReference(c);assert.deepEqual(r.slice(0,3),[0,0,0]);assert.ok(r[4]<1&&r[6]<r[4]);
  }
});
