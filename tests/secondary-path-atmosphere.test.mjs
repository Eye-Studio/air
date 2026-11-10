import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {useSecondarySkyOrigins} from '../shaders/webgpu/secondary-sky-origin.mjs';
import {useSecondaryPathAtmosphere} from '../shaders/webgpu/secondary-path-atmosphere.mjs';
const h=await loadRayTransport('glass'),range=h.builder.functionRange,ray=h.manifest.createRuntimeRaySourceProvider(h.ray);
const graphs=['Direct','Glass','Specular','Glossy'].flatMap(name=>[true,false].map(primaryWater=>
  h.manifest['build'+name+'TransportWGSL'](ray,{maxSpheres:32,worldGeometry:true,globalRelief:false,
    orbitalGeometry:true,primaryWater,cloudTransport:false})));
const pairs=graphs.flatMap(g=>Object.values(g.files)).map(raw=>{
  const source=useSecondarySkyOrigins(raw,range);return {raw,source,actual:useSecondaryPathAtmosphere(source,range)};
});

test('finite secondary air uses leg origin and cannot re-integrate a resolved sky miss',()=>{
  let witnesses=0;
  for(const {source,actual}of pairs){
    if(source===actual)continue;witnesses++;
    assert.match(actual,/fn addSecondaryPathAtmosphereAt/);
    assert.match(range(actual,'addSecondaryPathAtmosphereAt').text,/pathDist < 50\.0/);
    assert.match(range(actual,'addSecondaryPathAtmosphereAt').text,/integrateAtmosphereSegmentAt\(origin, rd, pathDist, true\)/);
    for(const name of ['glassShadeLeg','continuationComposeLeg','continuationComposeStoredLeg']){
      if(!source.includes('fn '+name+'('))continue;
      const before=range(source,name).text,after=range(actual,name).text;
      if(!before.includes('addPathAtmosphere('))continue;
      if(name==='glassShadeLeg')assert.equal(after,before.replace('if (applyAtm > 0.5)',
        'if (resolved.t >= 0.0 && applyAtm > 0.5)').replace('addPathAtmosphere(col, rd, dist)',
        'addSecondaryPathAtmosphereAt(col, ro, rd, dist)'));
      else if(name==='continuationComposeLeg')assert.equal(after,before.replace('if (parent.skipAtm < 0.5 && leg.applyAtm > 0.5)',
        'if (parent.resolved.t >= 0.0 && parent.skipAtm < 0.5 && leg.applyAtm > 0.5)')
        .replace('addPathAtmosphere(color, leg.rd, parent.pathDist)',
          'addSecondaryPathAtmosphereAt(color, leg.ro, leg.rd, parent.pathDist)'));
      else {
        const p='glassStageRecords[recordIndex].parents[legIndex]',l='glassStageRecords[recordIndex].base.legs[legIndex]';
        const hit=before.includes(p+'.resolved.t')?p+'.resolved.t':p+'.leaf.hit.t';
        assert.equal(after,before.replace(`if (${p}.skipAtm < 0.5 && ${l}.applyAtm > 0.5)`,
          `if (${hit} >= 0.0 && ${p}.skipAtm < 0.5 && ${l}.applyAtm > 0.5)`)
          .replace(`addPathAtmosphere(color, ${l}.rd, ${p}.pathDist)`,
            `addSecondaryPathAtmosphereAt(color, ${l}.ro, ${l}.rd, ${p}.pathDist)`));
      }
    }
    assert.throws(()=>useSecondaryPathAtmosphere(actual,range));
  }
  assert.ok(witnesses>=2);
});

test('actual compact/full stored-leg guards enforce finite ownership across the control matrix',()=>{
  let checked=0;
  for(const {source,actual}of pairs){
    if(source===actual||!actual.includes('fn continuationComposeStoredLeg('))continue;
    const body=range(actual,'continuationComposeStoredLeg').text;
    const outer=body.match(/if \(([^\n]*skipAtm[^\n]*applyAtm[^\n]*)\) \{/)[1];
    const inner=body.match(/if \(!\(([^\n]*reflectPolicy[^\n]*isGravityBody[^\n]*)\)\) \{/)[1];
    const bypass=range(actual,'addSecondaryPathAtmosphereAt').text.match(/if \(([^\n]+)\) \{/)[1];
    const admits=Function('glassStageRecords','recordIndex','legIndex',`return (${outer}) && !(${inner});`);
    const medium=Function('u','pathDist',`return !(${bypass});`);
    for(const t of [-1,0,100])for(const skipAtm of [0,1])for(const applyAtm of [0,1])
      for(const reflectPolicy of [0,1])for(const isGravityBody of [0,1])for(const pathDist of [49,50,1000])
        for(const enabled of [0,.5,1]){
          const hit={t,isGravityBody},parent={skipAtm,resolved:hit,leaf:{hit}};
          const records=[{base:{legs:[{applyAtm,reflectPolicy}]},parents:[parent]}];
          const observed=admits(records,0,0)&&medium({atmosphereParams:{z:enabled}},pathDist);
          const expected=t>=0&&skipAtm<.5&&applyAtm>.5&&!(reflectPolicy>.5&&isGravityBody>.5)
            &&enabled>=.5&&pathDist>=50;
          assert.equal(observed,expected);checked++;
        }
  }
  assert.equal(checked,864);
});

test('water-capable finite compose rejects overlapping air on a submerged parent segment',()=>{
  let wet=0,dry=0;
  for(const {actual}of pairs){
    if(!actual.includes('fn addSecondaryPathAtmosphereAt('))continue;
    const body=range(actual,'addSecondaryPathAtmosphereAt').text;
    const owners=['glassShadeLeg','continuationComposeLeg','continuationComposeStoredLeg']
      .filter(name=>actual.includes('fn '+name+'(')).map(name=>range(actual,name).text);
    const water=owners.some(text=>text.includes('.waterMode > 0.5')||text.includes('composeWaterColor('));
    assert.equal(body.includes('if (waterContains(origin)) { return sceneCol; }'),water);
    if(water)wet++;else dry++;
  }
  assert.ok(wet>0&&dry>0);
});

const validator=fileURLToPath(new URL('../native/target/debug/wgsl-validate'+(process.platform==='win32'?'.exe':''),import.meta.url));
test('paired sky/finite-air candidates compile actual wet and dry transport modules with Naga',
  {skip:existsSync(validator)?false:'Build Naga validator'},()=>{
    for(const {actual}of pairs){
      const result=spawnSync(validator,[],{input:actual,encoding:'utf8'});assert.equal(result.status,0,result.stderr);
    }
  });
