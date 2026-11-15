import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {PNG} from 'pngjs';
import {buildViewLodDenseFixture} from '../tools/helpers/view-lod-dense-fixture.mjs';
import {analyzeViewLodDense} from '../tools/helpers/view-lod-dense-analysis.mjs';
const load=(name,pin)=>{const b=readFileSync(new URL('../docs/evidence/'+name,import.meta.url));
  assert.equal(createHash('sha256').update(b).digest('hex'),pin);return unzipSync(b);};
const files=load('view-lod-dense-20261115.zip','e9807b61d9c4c4458f0a562d8d1bb6faf9932b49d3aefab0f58cd9b79f69517e');
const raster=Buffer.from(load('view-lod-raster-20261115.zip','9363148c15a6b63be3bea7ee2210b5053f855bb88cf1bf60135312cc19c86b2b')['probe/shift-0.bin']);
const roots=Buffer.from(load('view-lod-roots-20261115.zip','404b6cae8bcdbda97623b1e540042d45468b75db4857b67576ba1c54358a7ea3')['probe/actual.bin']);
const read=n=>Buffer.from(files[n]),json=n=>JSON.parse(read(n)),f=await buildViewLodDenseFixture(),bytes=read('probe/actual.bin');
test('dense actual GPU capture preserves numerical root body except explicit exhaustion return',()=>{
  const owner=json('owner.json');assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);assert.equal(owner.killError,null);
  assert.deepEqual(json('probe/execution.json').errors,[]);assert.deepEqual(json('probe/diagnostics.json'),[]);
  assert.equal(read('probe/source.wgsl').toString(),f.source);assert.ok(read('probe/rays.bin').equals(Buffer.from(f.input.buffer)));
  assert.ok(read('probe/uniforms.bin').equals(f.uniforms));
  const m=json('probe/metadata.json'),end='  return miss;\n}';assert.ok(m.canonicalFunction.endsWith(end));
  assert.equal(m.instrumentedFunction,m.canonicalFunction.slice(0,-end.length)+'  return -2.0;\n}');
});
test('dense normal/depth and unchanged positive cohort replay without ordinary acceptance',()=>{
  const result=analyzeViewLodDense(f,bytes,raster,roots),{worstDepthPixel,...initial}=result;
  assert.deepEqual(initial,json('probe/analysis.json'));assert.deepEqual(result,json('probe/analysis-detailed.json'));
  assert.equal(result.counts.common,113471);assert.equal(result.counts.exhausted,1);
  assert.equal(result.counts.rasterWithCanonicalMiss,0);assert.equal(result.counts.rasterWithExhaustion,0);
  assert.equal(result.maxCohortDepthDifference,0);assert.equal(result.depthMeters.max,4.22894287109375);
  assert.ok(worstDepthPixel.rasterVsBrute<.0003);assert.equal(result.ordinaryAccepted,false);
});
test('all visualized normal texels and invalid exhaustion/status/tail controls remain checked',()=>{
  const normal=PNG.sync.read(read('probe/canonical-normal.png')),diff=PNG.sync.read(read('probe/depth-difference.png'));
  assert.equal(normal.width,512);assert.equal(normal.height,320);assert.equal(diff.width,512);
  let exhausted=-1;
  for(let i=0;i<f.count;i++){
    const p=i*32,q=i*4,status=bytes.readFloatLE(p+8),t=bytes.readFloatLE(p),r=raster.readFloatLE(i*16+12);
    if(status===1)for(let k=0;k<3;k++)assert.equal(normal.data[q+k],Math.round((bytes.readFloatLE(p+16+k*4)*.5+.5)*220+20));
    else{assert.deepEqual(Array.from(normal.data.subarray(q,q+3)),status===2?[220,21,180]:[15,21,28]);if(status===2)exhausted=i;}
    if(status===1&&r>0)assert.equal(diff.data[q],Math.min(255,Math.round(Math.abs(t-r)/3*255)));
  }
  assert.ok(exhausted>=0);const forged=Buffer.from(bytes);forged.writeFloatLE(0,exhausted*32+8);
  assert.throws(()=>analyzeViewLodDense(f,forged,raster,roots));
  const tail=Buffer.from(bytes);tail.writeUInt32LE(0,f.count*32);assert.throws(()=>analyzeViewLodDense(f,tail,raster,roots));
  const nan=Buffer.from(bytes);nan.writeFloatLE(NaN,0);assert.throws(()=>analyzeViewLodDense(f,nan,raster,roots));
});
const validator=process.env.AIR_WGSL_VALIDATOR??fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe',import.meta.url));
test('dense actual canonical WGSL compiles in native Naga',{skip:!existsSync(validator)},()=>{
  const r=spawnSync(validator,[],{input:read('probe/source.wgsl'),encoding:'utf8',windowsHide:true,timeout:30000});
  assert.ifError(r.error);assert.equal(r.status,0,r.stderr||r.stdout);
});
