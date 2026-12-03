import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {buildRgbAtmosphereFixture} from '../tools/atmosphere-rgb-gpu.mjs';
import {createLateRasterAtmosphereWGSL} from '../shaders/webgpu/late-raster-atmosphere.mjs';
import {decodeHalf} from '../tools/helpers/half-float.mjs';
import {createHistoricalRgbProvider} from './helpers/historical-rgb-provider.mjs';
import {restoreEyeProjectionHistory} from './helpers/eye-projection-history.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const archive=await readFile(new URL('../docs/evidence/atmosphere-rgb-integration-20261110/gpu.zip',import.meta.url));
assert.equal(sha(archive),'5df3aebde4248b2e8aa264577b5cc71395de34f8d29e9a39e3de4deba3d34127');
const files=unzipSync(archive),read=name=>{assert.ok(files[name],name);return Buffer.from(files[name]);};

test('selected runtime scalar and cooperative sky GPU outputs preserve the independent spectral reference',async()=>{
  for(const path of ['runtime/owner.json','runtime/bounded/owner.json']) {
    const owner=JSON.parse(read(path));assert.equal(owner.passed,true);assert.equal(owner.code,0);
  }
  for(const kind of ['scalar','cooperative','sky-scalar','sky-cooperative']) {
    const f=await buildRgbAtmosphereFixture(kind),base='runtime/bounded/probe/'+kind+'/';
    const report=JSON.parse(read(base+'report.json'));assert.deepEqual(report.errors,[]);
    assert.deepEqual(report.expected,f.expected);
    for(const [name,source]of [['current',f.source],['scalar-opacity-control',f.mutant]]) {
      assert.equal(sha(read(base+name+'.wgsl')),sha(source),kind+'/'+name);
      const raw=read(base+name+'.bin');assert.equal(raw.length,f.floatCount*4);
      const values=Array.from(new Float32Array(raw.buffer,raw.byteOffset,f.floatCount));
      assert.deepEqual(values,report.planes[name].values);
      assert.equal(f.compare(values),name==='current');
    }
  }
});

test('selected late-raster GPU owner preserves mask, viewport, alpha and finite RGB with actual typed code',async()=>{
  const owner=JSON.parse(read('late/owner.json'));assert.equal(owner.passed,true);assert.equal(owner.code,0);
  const report=JSON.parse(read('late/probe/report.json'));assert.equal(report.executionPassed,true);assert.deepEqual(report.errors,[]);
  assert.deepEqual(JSON.parse(read('late/probe/errors.json')),{errors:[],failure:null,cleanup:[]});
  for(const [name,pin]of Object.entries(report.pins)) {
    const bytes=read('late/probe/'+name);assert.equal(bytes.length,pin.bytes);assert.equal(sha(bytes),pin.sha256);
  }
  const h=await loadRayTransport('glass'),ray=createHistoricalRgbProvider(h);
  const source=h.manifest.buildRayPassWGSL(ray,'atmosphere',{maxSpheres:32,worldGeometry:true,orbitalGeometry:false,
    primaryWater:false,lineLighting:false,globalRelief:false,cloudTransport:false,pruneStageFunctions:false,primarySkyDeferred:false});
  const actual=read('late/probe/executed.wgsl');
  const selector=h.window.EngineWgslModuleSelector;
  assert.equal(sha(actual),sha(createLateRasterAtmosphereWGSL(read('late/probe/canonical.wgsl').toString(),selector)));
  const current=createLateRasterAtmosphereWGSL(source,selector);
  assert.ok(restoreEyeProjectionHistory(current)===actual.toString().replace(/\s+/g,''),
    'selected WGSL must match the pinned GPU source after reversing the stereo projection delta');
  assert.match(actual.toString(),/color=color\*layer.transmission\+layer.scatter/);
  const off=read('late/probe/disabled.bin'),on=read('late/probe/enabled.bin');let changed=0,untouched=0;
  assert.equal(off.length,128*8*8);assert.equal(on.length,off.length);
  for(let y=0;y<8;y++)for(let x=0;x<128;x++) {
    const i=y*128+x,active=x>=64&&x<125&&y<7&&i%2===0;
    if(!active){untouched++;for(let k=0;k<4;k++){assert.equal(off.readUInt16LE(i*8+k*2),0x7e00);assert.equal(on.readUInt16LE(i*8+k*2),0x7e00);}continue;}
    assert.equal(off.readUInt16LE(i*8+6),0x4500);assert.equal(on.readUInt16LE(i*8+6),0x4500);
    for(let k=0;k<3;k++)assert.ok(Number.isFinite(decodeHalf(on.readUInt16LE(i*8+k*2))));
    if(!off.subarray(i*8,i*8+6).equals(on.subarray(i*8,i*8+6)))changed++;
  }
  assert.equal(changed,217);assert.equal(untouched,807);
});
