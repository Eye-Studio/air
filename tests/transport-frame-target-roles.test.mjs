import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRayTransport} from './helpers/ray-transport.mjs';
const h=await loadRayTransport('specular'),ray=h.manifest.createRuntimeRaySourceProvider(h.ray);
const p={maxSpheres:32,worldGeometry:true,orbitalGeometry:false,primaryWater:false,cloudTransport:false};
const specular=h.manifest.buildSpecularTransportWGSL(ray,p);
const direct=h.manifest.buildDirectTransportWGSL(ray,p);
const atmosphere=h.manifest.buildRayPassWGSL(ray,'atmosphere',p);

test('frame comparison separates lit base4 from reflected9 and final atmospheric HDR5',()=>{
  const declaration=(source,binding)=>source.match(new RegExp('@group\\(1\\) @binding\\('+binding+'\\) var ([^;]+);'))?.[1];
  assert.equal(declaration(direct.files['direct-compose.wgsl'],4),'litColor: texture_storage_2d<rgba16float, write>');
  assert.equal(declaration(specular.files['specular-compose.wgsl'],9),'fxTemp: texture_storage_2d<rgba16float, write>');
  assert.equal(declaration(atmosphere,9),'fxTemp: texture_storage_2d<rgba16float, read>');
  assert.equal(declaration(atmosphere,5),'fxColor: texture_storage_2d<rgba16float, write>');
});
