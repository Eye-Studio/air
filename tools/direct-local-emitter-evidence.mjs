import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import vm from 'node:vm';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const cases = ['ambient','headlamp-clear','headlamp-blocked','line-clear','line-blocked',
  'both-clear','both-blocked','shadows-off'];

export async function verifyDirectLocalEmitterCapture(directory) {
  const file = typeof directory === 'function' ? directory : name=>readFile(resolve(directory,name));
  const read = name => file('probe/'+name);
  const json = async name => JSON.parse(await read(name));
  const owner = JSON.parse(await file('owner.json'));
  assert.equal(owner.code,0); assert.equal(owner.deadlineExpired,false);
  const top = await json('report.json'), report = await json('execution-report.json');
  assert.equal(top.passed,true); assert.deepEqual(top.errors,[]);
  assert.deepEqual(top.execution,report); assert.equal(report.passed,true);
  assert.equal(report.baselineOnly,false);
  const contracts=await json('contracts.json');
  // Scene buffer count includes the shared uniform; three more are tile/scratch/readback.
  const owned=contracts.sceneLayout.filter(e=>e.buffer||e.texture).length
    +contracts.layouts[contracts.passLayouts.direct].length+3;
  assert.equal(owned,26); assert.equal(report.resourcesDestroyed,owned);
  assert.equal(top.enabledLimits.maxStorageBuffersPerShaderStage,8);
  assert.deepEqual(top.records.map(r=>r.label),['canonical','analytic-combined']);
  const original = await read('canonical.wgsl');
  assert.equal(sha(original),'2ed0bde53b501c175a9e6f910bdec049e9ecb779b4aedae3e178a71b2a969cbd');
  assert.ok(original.equals(await read('reference-original.wgsl')));
  const window = {};
  vm.runInNewContext(await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),{window});
  window.EngineShaderChunks = {webgpuRay:{createRayShadowLocalWGSL:()=>original.toString(),createRayLineLightShadingWGSL:()=>original.toString()}};
  vm.runInNewContext((await read('local-shadow-method.js')).toString(),{window});
  assert.equal((await read('analytic-combined.wgsl')).toString(),window.EngineLocalShadowMethod.specialize(original.toString(),3,'directMain'));
  for (const row of top.records) assert.equal(sha(await read(row.label+'.wgsl')),row.sha256);
  const manifest = await json('canonical-manifest.json');
  assert.deepEqual(manifest,await json('candidate-manifest.json'));
  assert.equal(manifest.entryPoint,'directMain'); assert.equal(manifest.bytesPerPixel,16);
  assert.equal(manifest.primaryWater,false); assert.equal(manifest.layouts.DirectCompactPixel.stride,16);
  const seed = await read('execution-seed.f32.bin'); assert.equal(seed.length,1024);
  assert.ok(seed.equals(await read('baseline-execution-seed.f32.bin')));
  const spheres=await read('execution-spheres.bin'),line=await read('execution-lines.bin');
  const expectedSpheres=new Float32Array(32*16);expectedSpheres.set([0,5,0,1]);
  assert.ok(spheres.equals(Buffer.from(expectedSpheres.buffer)));
  assert.ok(line.equals(Buffer.from(new Float32Array([-4,10,0,.15,4,10,0,3,1,.8,.6,0]).buffer)));
  const g = await Promise.all([0,1,2,3].map(i=>read('execution-gbuffer-'+i+'.bin')));
  assert.deepEqual(g.map(b=>b.length),[1024,512,512,512]);
  for (let i=0;i<64;i++) {
    const kind=i%16;
    assert.deepEqual([0,1,2,3].map(k=>seed.readFloatLE(i*16+k*4)),[91+i,92+i,93+i,.375+i/256]);
    assert.deepEqual([0,1,2,3].map(k=>g[0].readFloatLE(i*16+k*4)),[0,kind===9?-1:1,0,[2,7].includes(kind)?-1:4]);
    assert.deepEqual([0,1,2,3].map(k=>g[1].readUInt16LE(i*8+k*2)),kind===13?[0x3a00,0x3800,0x3400,0]:[0x3400,0x3800,0x3a00,0]);
    assert.deepEqual([0,1,2,3].map(k=>g[2].readUInt16LE(i*8+k*2)),[0x3800,kind===1?0x4000:0,[8,11].includes(kind)?0x4400:kind===5?0x4000:kind===6?0x3c00:0,0xbc00]);
  }
  assert.ok(g[3].every(b=>b===0));
  assert.deepEqual(report.cases.map(c=>c.name),cases);
  const baseline=await json('baseline-execution-report.json');
  assert.equal(baseline.baselineOnly,true); assert.equal(baseline.completed,true);
  assert.equal(baseline.passed,false); assert.equal(baseline.resourcesDestroyed,owned);
  const colors={};
  for (const [n,name] of cases.entries()) {
    const a=await read('execution-'+name+'-canonical.bin'),b=await read('execution-'+name+'-candidate.bin');
    assert.equal(a.length,1024); assert.ok(a.equals(b),'Complete Direct scratch '+name);
    assert.ok(a.equals(await read('baseline-execution-'+name+'-canonical.bin')),'Retained baseline '+name);
    assert.equal(sha(a),report.cases[n].canonicalSha256);
    for(let j=0;j<a.length;j+=4)assert.ok(Number.isFinite(a.readFloatLE(j)));
    for(let i=0;i<64;i++) {
      assert.ok(a.subarray(i*16+12,i*16+16).equals(seed.subarray(i*16+12,i*16+16)),'Solar visibility preserved');
      if([2,7,8,11].includes(i%16))assert.ok(a.subarray(i*16,i*16+16).equals(seed.subarray(i*16,i*16+16)),'Guarded record preserved');
    }
    const u=await read('execution-'+name+'-uniform.bin'); assert.equal(u.length,496);
    assert.ok(u.equals(await read('baseline-execution-'+name+'-uniform.bin')));
    const [headlamp,lineCount,sphereCount,shadows]=[
      [0,0,0,1],[2,0,0,1],[2,0,1,1],[0,1,0,1],
      [0,1,1,1],[2,1,0,1],[2,1,1,1],[2,1,1,0]][n];
    const expected=new Float32Array(124);expected.set([8,8,0,0]);expected.set([0,1,4,60],4);
    expected[13]=shadows;expected[14]=3;expected[18]=1;expected[20]=1;expected[24]=100;expected[27]=sphereCount;
    expected.set([0,10,0,headlamp],32);expected.set([1,.8,.6,0],36);expected.set([0,1,0,0],40);
    expected.set([0,-100,0,1],56);expected.set([0,100,lineCount,.15],88);expected.set([0,-1,0,.5],92);expected[96]=1;
    expected.set([0,0,-1],72);expected.set([1,0,0],76);expected.set([0,1,0],80);
    assert.ok(u.equals(Buffer.from(expected.buffer)),'Exact uniform recipe '+name);
    colors[name]=[0,1,2].map(k=>a.readFloatLE(k*4));
    assert.deepEqual(colors[name],report.cases[n].firstColor);
  }
  const energy=c=>c.reduce((a,b)=>a+b,0);
  for(const lamp of ['headlamp','line']) {
    assert.ok(energy(colors[lamp+'-clear'])>energy(colors.ambient));
    assert.ok(energy(colors[lamp+'-blocked'])<energy(colors[lamp+'-clear']));
  }
  assert.deepEqual(colors['shadows-off'],colors['both-clear']);
  return {passed:true,cases:cases.length,completeScratchExact:true,positiveLightAndShadow:true,
    records:top.records,limits:'Direct16B synthetic G-buffer kernel only, not whole-frame/browser/native/mobile/FPS acceptance'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)
  console.log(JSON.stringify(await verifyDirectLocalEmitterCapture(process.argv[2]),null,2));
