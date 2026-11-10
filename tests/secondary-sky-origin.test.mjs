import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {useSecondarySkyOrigins} from '../shaders/webgpu/secondary-sky-origin.mjs';
const h=await loadRayTransport('specular'),range=h.builder.functionRange;
const params={maxSpheres:32,worldGeometry:true,orbitalGeometry:false,globalRelief:false,
  primaryWater:true,cloudTransport:false,proPrimarySkyMiss:true};
const ray=h.manifest.createRuntimeRaySourceProvider(h.ray);
const graphs=['Direct','Glass','Specular','Glossy'].map(name=>h.manifest['build'+name+'TransportWGSL'](ray,params));
const sources=graphs.flatMap(g=>Object.values(g.files));

test('opt-in secondary sky derives spatial evaluation from the continuation origin without modifying primary sky',()=>{
  let changed=0;
  for(const source of sources){
    const result=useSecondarySkyOrigins(source,range);
    if(result===source)continue;changed++;
    assert.equal(range(result,'getSkyColorInternal').text,range(source,'getSkyColorInternal').text);
    const secondary=range(result,'getSecondarySkyColorAt').text;
    assert.doesNotMatch(secondary,/uCamPos\(\)|sunInCameraFrame\(/);
    assert.match(secondary,/intersectGravityBody\(origin \+ localUp \* SURFACE_RAY_BIAS, rd\)/);
    assert.match(secondary,/secondarySunVisibilityAt\(origin, sunDir\)/);
    assert.match(secondary,/secondarySceneSunVisibilityAt\(origin, sunDir\)/);
    assert.match(secondary,/integrateAtmosphereSegmentAt\(origin, rd, bodyBlockRay, false\)/);
    const original=range(source,'integrateAtmosphereSegment').text;
    assert.equal(range(result,'integrateAtmosphereSegmentAt').text,
      original.replace('fn integrateAtmosphereSegment(rd: vec3f, maxDist: f32, traceBody: bool)',
        'fn integrateAtmosphereSegmentAt(origin: vec3f, rd: vec3f, maxDist: f32, traceBody: bool)').replaceAll('uCamPos()','origin'));
    assert.doesNotMatch(result,/getSkyColor\((?:rd|leaf\.rd)\)/);
    assert.throws(()=>useSecondarySkyOrigins(result,range));
  }
  assert.ok(changed>=4);
});

const validator=fileURLToPath(new URL('../native/target/debug/wgsl-validate'+(process.platform==='win32'?'.exe':''),import.meta.url));
test('actual transformed Direct Glass Specular Glossy stage modules validate with Naga',
  {skip:existsSync(validator)?false:'Build Naga validator'},()=>{
    for(const source of sources){
      const result=spawnSync(validator,[],{input:useSecondarySkyOrigins(source,range),encoding:'utf8'});
      assert.equal(result.status,0,result.stderr);
    }
  });
