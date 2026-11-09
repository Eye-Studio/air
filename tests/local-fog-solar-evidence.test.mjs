import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {createLocalFogVolume} from '../engine/world/local-fog-volume.mjs';
import {createLocalFogVolumeWGSL} from '../shaders/webgpu/local-fog-volume.mjs';
import {createLocalFogLightingWGSL} from '../shaders/webgpu/local-fog-lighting.mjs';
import {fogScatterReference} from './helpers/local-fog-scatter-reference.mjs';
const base=new URL('../docs/evidence/local-fog-solar-20261109/',import.meta.url);
const read=name=>readFileSync(new URL(name,base));
const sha=b=>createHash('sha256').update(b).digest('hex');

test('solar fog receipt authenticates executed source, poisoned output coverage and independent numeric oracle',()=>{
 const raw=read('report.json');assert.equal(sha(raw),'2f1f4fa6ad180bf5d227b99e880b81536657f905d3317717d914e02abf6eca5a');
 const report=JSON.parse(raw);assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);
 for(const [name,pin]of Object.entries(report.pins)){assert.doesNotMatch(name,/[/\\]|^\./);const b=read(name);assert.equal(b.length,pin.bytes);assert.equal(sha(b),pin.sha256);}
 assert.ok(read('executed.wgsl').toString().startsWith(createLocalFogVolumeWGSL()+createLocalFogLightingWGSL()));
 const cases=JSON.parse(read('cases.json')),output=read('outputs.bin');assert.equal(cases.length,8);assert.equal(output.length,128);
 for(const [i,c]of cases.entries()){
  const volume=createLocalFogVolume({radii:[100,30,100],visibilityMeters:40});
  const reference=fogScatterReference({...volume,extinction:c.extinction},c.origin,c.direction,c.distance,c.sun,c.intensity);
  for(let k=0;k<3;k++){const actual=output.readFloatLE(i*16+k*4);assert.equal(actual,report.results[i].rgb[k]);assert.ok(Number.isFinite(actual)&&Math.abs(actual-reference[k])<2e-5+2e-4*reference[k]);}
  assert.equal(output.readFloatLE(i*16+12),1);
 }
 assert.ok(report.results[0].rgb.every(v=>v>0));
 for(const result of report.results.slice(3))assert.deepEqual(result.rgb,[0,0,0]);
 assert.match(report.scope,/No tree shadows, ordinary image or FPS/);
});
