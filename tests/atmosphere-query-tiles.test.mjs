import test from 'node:test';
import assert from 'node:assert/strict';
import {atmosphereQueryTiles} from '../rhi/atmosphere-query-tiles.mjs';
test('bounded lazy tiles cover every pixel once including partial edges',()=>{
  for(const [width,height,capacity,bound] of [[512,320,4096,12],[19,13,64,3],[1,1,1,1]]){
    const plan=atmosphereQueryTiles({width,height,capacity,maxRequestsPerPixel:bound});
    const seen=new Uint8Array(width*height);let count=0;
    for(const tile of plan){count++;assert.ok(tile.maxRequests<=capacity);
      assert.ok(tile.workgroups[0]*8>=tile.width&&tile.workgroups[1]*8>=tile.height);
      for(let y=tile.y;y<tile.y+tile.height;y++)for(let x=tile.x;x<tile.x+tile.width;x++)seen[y*width+x]++;
    }
    assert.equal(count,plan.count);assert.ok(seen.every(n=>n===1));
    assert.equal(plan.bufferBytes,32+capacity*64);
  }
});
test('invalid and unbounded tile admissions reject',()=>{
  for(const options of [{},{width:2,height:2,capacity:1,maxRequestsPerPixel:2},
    {width:16385,height:1,capacity:4096,maxRequestsPerPixel:12}])
    assert.throws(()=>atmosphereQueryTiles(options));
});
test('larger admitted queue reduces passes while packed attempts/fallbacks cannot carry',()=>{
  const plan=atmosphereQueryTiles({width:512,height:320,capacity:65536,maxRequestsPerPixel:12});
  assert.equal(plan.count,32);assert.equal(plan.bufferBytes,4194336);
  for(const tile of plan){assert.ok(tile.maxRequests<=65535);assert.ok(tile.maxRequests*65536+tile.maxRequests<=0xffffffff);}
  const active=[...plan].find(tile=>192>=tile.x&&192<tile.x+tile.width&&156>=tile.y&&156<tile.y+tile.height);
  assert.equal(active.y,150);assert.equal(((156-active.y)*active.width+192-active.x)*12,39168);
});
