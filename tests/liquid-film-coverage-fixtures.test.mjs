import test from 'node:test';
import assert from 'node:assert/strict';
import {filmCoverageNegativeControl} from './liquid-film-coverage-fixtures.mjs';
import {planLiquidSupportTiles} from '../engine/water/liquid-sparse-support.mjs';
const options={referenceCapacity:512,tileCapacity:64,pitch:.002,supportRadius:Math.fround(.016),tileCells:8,planarFilm:true};
const deposits=Float32Array.of(.4,0,1e-6,0,.4,0,1e-6,0);
test('coverage controls preserve structural CSR and matching status while changing membership',()=>{
  const healthy=planLiquidSupportTiles({...options,positions:deposits,count:2,
    maxTiles:options.tileCapacity,maxReferences:options.referenceCapacity});
  for(const kind of ['missing-deposit','missing-tile','extra-tile','stale-placement']) {
    const {words,status,plan}=filmCoverageNegativeControl(deposits,options,kind);
    assert.deepEqual([...status],[0,words[1],words[2],2]);assert.equal(words[3],2);assert.equal(words[7],2);
    assert.equal(plan.offsets[0],0);assert.equal(plan.offsets.at(-1),plan.referenceCount);
    for(let t=0;t<plan.tileCount;t++){
      assert.equal(plan.tileCoords[t*3+1],0);
      assert.ok(plan.offsets[t+1]>plan.offsets[t]);
      const ids=plan.indices.slice(plan.offsets[t],plan.offsets[t+1]);
      assert.ok(ids.every((id,i)=>id<2&&(i===0||id>ids[i-1])));
    }
    if(kind==='missing-deposit')assert.equal(plan.referenceCount,healthy.referenceCount/2);
    if(kind==='missing-tile')assert.equal(plan.tileCount,healthy.tileCount-1);
    if(kind==='extra-tile')assert.equal(plan.tileCount,healthy.tileCount+1);
    if(kind==='stale-placement')assert.notDeepEqual(plan.tileCoords,healthy.tileCoords);
  }
});
