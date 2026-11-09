import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {PNG} from 'pngjs';
import {decodeHalf} from '../tools/helpers/half-float.mjs';
import {createLocalFogComposeWGSL} from '../shaders/webgpu/local-fog-compose.mjs';
import {RIGID_PRO_SURFACE_WGSL} from '../shaders/webgpu/rigid-pro-surface.mjs';
import {localFogTransmittance} from '../engine/world/local-fog-volume.mjs';
import {restoreConstantSourceFog} from './helpers/forest-historical-source.mjs';
const root=new URL('../docs/evidence/forest-prototype-20261108/',import.meta.url);
const load=name=>readFile(new URL(name,root));

test('retained forest is actual geometry/raster/fog execution with independently authenticated sources and HDR',async()=>{
  const report=JSON.parse(await load('report.json'));assert.equal(report.executionPassed,true);assert.deepEqual(report.errors,[]);
  for(const [name,pin]of Object.entries(report.pins)){const raw=await load(name);assert.equal(raw.length,pin.bytes);assert.equal(createHash('sha256').update(raw).digest('hex'),pin.sha256);}
  assert.equal((await load('fog.wgsl')).toString(),restoreConstantSourceFog(createLocalFogComposeWGSL()));assert.equal((await load('rigid.wgsl')).toString(),RIGID_PRO_SURFACE_WGSL);
  const fixture=JSON.parse(await load('fixture.json'));assert.equal(fixture.trees,624);assert.equal(fixture.triangles,46176);
  assert.equal(report.frontFace,'cw');assert.ok(report.treePixels>60000);assert.equal(report.resourcesAfterDispose,0);
  assert.equal(report.ordinaryAccepted,false);assert.equal(report.performanceAccepted,false);assert.match(report.scope,/synthetic local ground/);
  const before=await load('before-fog.bin'),after=await load('after-fog.bin');
  assert.deepEqual(await load('depth.bin'),await load('after-depth.bin'));assert.deepEqual(await load('material.bin'),await load('after-material.bin'));
  for(let p=0;p<512*320;p++)assert.equal(before.readUInt16LE(p*8+6),after.readUInt16LE(p*8+6));
  const origin=['x','y','z'].map(k=>fixture.view.renderOrigin[k]+fixture.view.camPos[k]);
  const probes=JSON.parse(await load('fog-probes.json'));
  for(const probe of probes){
    const {x,y,distance}=probe,u=(x+.5-256)/320,v=(160-y-.5)/320,scale=Math.tan(fixture.frame.fov*Math.PI/360);
    const {camForward:f,camRight:r,camUp:a}=fixture.view,dir=['x','y','z'].map(k=>f[k]+scale*(u*r[k]+v*a[k])),length=Math.hypot(...dir);
    const transmission=localFogTransmittance(fixture.fog,origin,dir.map(x=>x/length),distance>0?distance:1e7);
    assert.ok(Math.abs(transmission-probe.transmission)<1e-10);
    for(let c=0;c<3;c++){
      const expected=probe.before[c]*transmission+fixture.sourceRadiance[c]*(1-transmission);
      assert.equal(expected,probe.expected[c]);assert.ok(Math.abs(probe.after[c]-expected)<=.00003+.002*Math.abs(expected));
    }
  }
  for(const [name,raw]of [['before',before],['after',after]]){
    const png=PNG.sync.read(await load(`${name}-fog.png`));assert.equal(png.width,512);assert.equal(png.height,320);
    for(let p=0;p<512*320;p++)for(let c=0;c<3;c++){
      const value=Math.max(0,decodeHalf(raw.readUInt16LE(p*8+c*2))),expected=Math.round(255*Math.min(1,Math.pow(value/(value+1),.4545)));
      assert.equal(png.data[p*4+c],expected);
    }
  }
});
