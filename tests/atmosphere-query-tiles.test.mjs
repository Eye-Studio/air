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
