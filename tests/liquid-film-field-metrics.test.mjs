import test from 'node:test';
import assert from 'node:assert/strict';
import {measureSparseFilmGraph} from '../engine/water/liquid-film-field-metrics.mjs';
import {createSparseFilmFieldReference} from '../engine/water/liquid-sparse-film-reference.mjs';
import {createLiquidFilmSpec} from '../engine/water/liquid-film.mjs';
const pose=Float32Array.of(0,.1,0,0,0,0,0,1,0,0,0,0),spec=createLiquidFilmSpec({footprintM:.016});
const options={depositCapacity:8,referenceCapacity:128,tileCapacity:64,nodeCapacity:5184,pitch:.002,tileCells:8};
test('bilinear graph accounts for cells once and shared nodes coherently',()=>{
  const deposits=Float32Array.of(.03,.02,1e-6,0,.04,.02,2e-6,0);
  const field=createSparseFilmFieldReference(deposits,pose,spec,options),metric=measureSparseFilmGraph(field.words);
  assert.ok(metric.duplicateNodes>0);assert.ok(metric.uniqueNodes<field.words[2]);
  assert.ok(Math.abs(metric.volumeM3/field.volumeM3-1)<1e-4);
  const empty=createSparseFilmFieldReference(new Float32Array(),pose,spec,options);
  assert.equal(measureSparseFilmGraph(empty.words).volumeM3,0);
});
test('a graph cannot silently integrate mismatched duplicate boundaries or repeated tiles',()=>{
  const field=createSparseFilmFieldReference(Float32Array.of(.03,.02,1e-6,0),pose,spec,options);
  const base=32+options.tileCapacity*4,words=field.words.slice();
  const coords=new Int32Array(words.buffer),seen=new Map();let duplicate;
  for(let t=0;t<words[1]&&duplicate===undefined;t++)for(let n=0;n<81;n++){
    const key=`${coords[32+t*4]*8+n%9},${coords[34+t*4]*8+Math.floor(n/9)}`;
    if(seen.has(key)){duplicate=base+(t*81+n)*4;break;}seen.set(key,true);
  }
  assert.notEqual(duplicate,undefined);new Float32Array(words.buffer)[duplicate]+=.001;
  assert.throws(()=>measureSparseFilmGraph(words),/incoherent/);
  const repeated=field.words.slice();repeated.set(repeated.subarray(32,35),36);
  assert.throws(()=>measureSparseFilmGraph(repeated),/directory/);
});
