import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {loadRayTransport} from './helpers/ray-transport.mjs';

test('removing unreachable softShadow preserves all 42 actual transport modules',async()=>{
  const before=JSON.parse(readFileSync(new URL('./fixtures/local-shadow-stage-before-cleanup.json',import.meta.url)));
  const h=await loadRayTransport('direct'),runtime=h.manifest.createRuntimeRaySourceProvider(h.ray);
  const chunk=h.ray.createRayShadowLocalWGSL();assert.doesNotMatch(chunk,/\bfn softShadow\(/);
  const rows=[];
  for(const primaryWater of [false,true])for(const kind of ['direct','specular','glass','glossy']){
    const graph=h.manifest['build'+kind[0].toUpperCase()+kind.slice(1)+'TransportWGSL'](runtime,{
      maxSpheres:32,worldGeometry:true,globalRelief:true,primaryWater,cloudTransport:false});
    for(const [file,code]of Object.entries(graph.files))rows.push({kind,primaryWater,file,
      bytes:Buffer.byteLength(code),sha256:createHash('sha256').update(code).digest('hex'),
      softShadow:/fn softShadow\(/.test(code),silhouette:/fn sphereSilhouetteBlock\(/.test(code)});
  }
  assert.equal(rows.length,42);
  for(let i=0;i<rows.length;i++)assert.deepEqual(rows[i],before[i],rows[i].kind+'/'+rows[i].file+'/'+rows[i].primaryWater);
});
