import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {verifyBrightSourcePresentation} from '../tools/pack-bright-source-presentation-evidence.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const archive=await readFile(new URL('../docs/evidence/bright-source-presentation-20261110/gpu.zip',import.meta.url));
assert.equal(sha(archive),'37feea9d70ca22c8016aa24cd19fc8df746146e4da80564e078f980d025eb7a7');
const files=unzipSync(archive),read=async name=>{assert.ok(files[name],name);return Buffer.from(files[name]);};

test('actual presentation removes nonfinite source contours while twelve valid HDR frames remain byte-exact',async()=>{
  const result=await verifyBrightSourcePresentation(read);
  assert.deepEqual(result,JSON.parse(await read('summary.json')));
});

test('both sampling paths bound rgba16float overflow before AA/cubic arithmetic without changing the binding contract',async()=>{
  const context={window:{}};vm.runInNewContext(await readFile(new URL('../shaders/webgpu/blit.js',import.meta.url),'utf8'),context);
  const make=context.window.EngineShaderChunks.webgpuBlit.createBlitWGSL;
  for(const upscale of [false,true]){
    const source=make({upscale});assert.match(source,/clamp\(color, vec3f\(0\.0\), vec3f\(65504\.0\)\)/);
    assert.match(source,/return presentationRadiance\(textureSampleLevel/);
    if(upscale)assert.match(source,/let value = presentationRadiance\(textureLoad/);
    assert.deepEqual([...source.matchAll(/@group\((\d+)\) @binding\((\d+)\)/g)].map(m=>[m[1],m[2]]),[['0','0'],['0','1'],['0','2']]);
  }
});

test('rehashed black pixels cannot pass the repaired bright-edge receipt',async()=>{
  const key='invalid-infinity-ring-cubic-aa-rgba.bin',data=Buffer.from(await read('after/probe/'+key));data[0]=0;
  const report=JSON.parse(await read('after/probe/report.json'));report.pins[key]={bytes:data.length,sha256:sha(data)};
  await assert.rejects(verifyBrightSourcePresentation(name=>name==='after/probe/'+key?data:
    name==='after/probe/report.json'?Buffer.from(JSON.stringify(report)):read(name)),error=>error.name==='AssertionError');
});
