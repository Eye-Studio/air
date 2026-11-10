import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRayTransport} from './helpers/ray-transport.mjs';
const h=await loadRayTransport('direct'),raw=h.ray;
const current=h.manifest.createRuntimeRaySourceProvider(raw);

test('one immutable runtime source policy calibrates stars without mutating captured legacy factories',()=>{
  const before=raw.createRayStarsWGSL(),sky=raw.createRaySkyWGSL();
  const options=Object.freeze({proPrimarySkyMiss:true,pointDiffuseSky:true,stellarRadiometry:false});
  assert.notEqual(current,raw);assert.equal(current.stellarSourceRevision,'radiometric-v2');
  assert.equal(current.createRayHeaderWGSL,raw.createRayHeaderWGSL);
  assert.equal(current.createRayStarsWGSL(options),raw.createRayStarsWGSL({stellarRadiometry:true}));
  assert.equal(current.createRaySkyWGSL(options),h.window.EngineAtmosphereTransport.transform(raw.createRaySkyWGSL({...options,stellarRadiometry:true})));
  assert.equal(raw.createRayStarsWGSL(),before);assert.equal(raw.createRaySkyWGSL(),sky);
  assert.match(before,/return stars;/);assert.match(sky,/cameraSunFade/);
  assert.doesNotMatch(current.createRaySkyWGSL(options),/cameraSunFade/);
  for(const value of [null,{},[],{createRayStarsWGSL(){}}])assert.throws(()=>h.manifest.createRuntimeRaySourceProvider(value));
  for(const value of [null,0,1,'true']) {
    assert.throws(()=>raw.createRayStarsWGSL({stellarRadiometry:value}));
    assert.throws(()=>raw.createRaySkyWGSL({stellarRadiometry:value}));
  }
});

test('radiometric normalization integrates the existing procedural kernel in the shared solar units',()=>{
  const integrate=r=>{
    let sum=0;const count=10000;
    for(let i=0;i<count;i++){const x=(i+.5)/count;sum+=(1-3*x*x+2*x*x*x)*x;}
    return sum/count*2*Math.PI*r*r;
  };
  for(const r of [.105,.205])assert.ok(Math.abs(integrate(r)/(.3*Math.PI*r*r)-1)<1e-7);
  const solid=.3*Math.PI*(.72*.105**2+1.95*.205**2)/(54*108);
  const zero=(36*.06*Math.PI)*(2.518021002e-8/1361),scale=zero/solid;
  assert.ok(scale>8e-6&&scale<9e-6);
  const source=current.createRayStarsWGSL();
  assert.match(source,/36\.0 \* SOLAR_IRRADIANCE_PER_UNIT/);
  assert.match(source,/2\.518021002e-8 \/ 1361\.0/);
  assert.match(source,/return stars \* STAR_RADIANCE_SCALE;/);
  assert.match(source,/1\.0 - smoothstep\(0\.0, 0\.105, length\(d\)\)/);
  assert.doesNotMatch(source,/smoothstep\(0\.\d+, 0\.0/);
  assert.doesNotMatch(h.builder.functionRange(source,'getStarField').text,/u\.|uCameraHeight|sunVisible|exposure|atmosphere/);
});

test('active Direct, glass, specular and glossy sky leaves share the same star energy and no disk fade',()=>{
  const params={maxSpheres:32,worldGeometry:true,orbitalGeometry:false,primaryWater:false,
    globalRelief:false,cloudTransport:false,proPrimarySkyMiss:true};
  let witnesses=0;
  for(const build of ['buildDirectTransportWGSL','buildGlassTransportWGSL','buildSpecularTransportWGSL','buildGlossyTransportWGSL']) {
    const graph=h.manifest[build](current,params);
    for(const code of Object.values(graph.files))if(code.includes('fn getStarField(')){
      witnesses++;assert.match(code,/return stars \* STAR_RADIANCE_SCALE;/);assert.doesNotMatch(code,/cameraSunFade/);
      assert.match(code,/integrateAtmosphere/);
    }
  }
  assert.ok(witnesses>=4);
});

test('resolved atmosphere compositor derives the same current sky policy',()=>{
  const canonical=h.manifest.buildRayPassWGSL(current,'atmosphere',{maxSpheres:32,worldGeometry:true,
    orbitalGeometry:false,primaryWater:false,cloudTransport:false,primarySkyDeferred:true});
  const code=current.createAtmosphereCooperativeCompositePassWGSL(canonical,
    {worldGeometry:true,primaryWater:false,clouds:false,primarySkyDeferred:true,stellarRadiometry:false});
  assert.match(code,/fn getPrimarySkyColorResolved/);assert.doesNotMatch(code,/cameraSunFade/);
  assert.match(code,/return stars \* STAR_RADIANCE_SCALE;/);
});
