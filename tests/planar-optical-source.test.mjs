import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createPlanarOpticalSourceWGSL} from '../shaders/webgpu/planar-optical-source.mjs';
import {loadPlanarOpticalCases} from '../tools/helpers/planar-optical-cases.mjs';
import {createOpticalEvidenceReader} from '../tools/helpers/optical-evidence-reader.mjs';

const archive=await createOpticalEvidenceReader(new URL('../docs/evidence/planar-optical-source-20261108/',import.meta.url));
const report=JSON.parse(await archive.readArtifact('report.json'));
const input=await archive.readArtifact('inputs.bin'), output=await archive.readArtifact('outputs.bin');
const cases=JSON.parse(await archive.readArtifact('cases.json'));
const f=(i,w)=>input.readFloatLE(i*112+w*4);
const out=(i,w)=>output.readFloatLE(i*32+w*4);

test('retained GPU data and current source authenticate without image/native/FPS acceptance',async()=>{
  for(const name of Object.keys(archive.index.artifacts)) {
    const bytes=await archive.readArtifact(name);
    if(name.startsWith('source-'))assert.equal(bytes.toString().replaceAll('\r\n','\n'),
      (await readFile(new URL('../'+name.slice(7,-4).replaceAll('__','/'),import.meta.url),'utf8')).replaceAll('\r\n','\n'));
  }
  assert.equal(report.executionPassed,true);assert.deepEqual(report.errors,[]);
  assert.equal(report.ordinaryAccepted,false);assert.equal(report.qualityAccepted,false);assert.equal(report.performanceAccepted,false);
  assert.equal(report.cases,cases.length);assert.equal(input.length,cases.length*112);assert.equal(output.length,cases.length*32);
  assert.ok((await archive.readArtifact('shader.wgsl')).toString().startsWith(createPlanarOpticalSourceWGSL()));
});

test('actual box-face path eligibility and analytic fixtures reproduce the exact executed packets',async()=>{
  const fixture=await loadPlanarOpticalCases();assert.equal(fixture.eligible,report.actualPlanarPaths);assert.ok(fixture.eligible>10000);
  const words=new Float32Array(fixture.cases.length*28);fixture.cases.forEach((c,i)=>words.set(c.words,i*28));
  assert.deepEqual(Buffer.from(words.buffer),input);
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.cases.map(({label,valid,virtualRelative})=>({label,valid,virtualRelative})))),cases);
});

test('all valid GPU virtual sources agree with independent reflected fixed points',()=>{
  let maxPositionError=0,maxDepthError=0,valid=0,rejected=0;
  cases.forEach((c,i)=>{
    assert.equal(out(i,4),c.valid?1:0,c.label);
    if(!c.valid){assert.ok(output.subarray(i*32,(i+1)*32).every(v=>v===0));rejected++;return;}
    valid++;const positionError=Math.hypot(...c.virtualRelative.map((v,j)=>out(i,j)-v));
    const depthError=Math.abs(out(i,3)-Math.hypot(...c.virtualRelative));
    assert.ok(positionError<.0002,c.label);assert.ok(depthError<.0002,c.label);
    maxPositionError=Math.max(maxPositionError,positionError);maxDepthError=Math.max(maxDepthError,depthError);
    assert.ok(out(i,5)<=f(i,15));assert.ok(out(i,6)<=f(i,15));assert.ok(out(i,7)<=f(i,19));
  });
  assert.deepEqual({valid,rejected,maxPositionError,maxDepthError},
    {valid:report.valid,rejected:report.rejected,maxPositionError:report.maxPositionError,maxDepthError:report.maxDepthError});
});

test('64 lens positions see the same fixed virtual object, not the receiver depth',()=>{
  for(const prefix of ['floor-','rotated-']) {
    const indices=cases.flatMap((c,i)=>c.label.startsWith(prefix)?[i]:[]);assert.equal(indices.length,64);
    const first=indices[0],point=[0,1,2].map(j=>out(first,j)+f(first,j));
    for(const i of indices) {
      assert.ok(Math.hypot(...point.map((v,j)=>out(i,j)+f(i,j)-v))<.00002);
      assert.ok(out(i,3)>f(i,3)+1,'finite reflected depth is not the primary surface depth');
    }
  }
});

test('uncertified, non-mirror, miss, normal/origin/direction and nonfinite inputs reject',()=>{
  const rejected=cases.filter(c=>!c.valid).map(c=>c.label);
  assert.deepEqual(rejected,['uncertified','not-mirror','secondary-miss','primary-miss','wrong-oriented-normal',
    'offset-path','wrong-plane','wrong-origin','invalid-tolerance','oversized-tolerance','nan','infinite']);
  const source=createPlanarOpticalSourceWGSL();
  assert.match(source,/planePointAndCertificate.w!=1.0/);assert.match(source,/planeNormalAndExactMirror.w!=1.0/);
  assert.match(source,/0.5\*bias/);assert.doesNotMatch(source,/sphereId|roughness|t1\+t2/);
});
