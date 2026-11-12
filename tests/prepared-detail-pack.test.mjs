import test from 'node:test';
import assert from 'node:assert/strict';
import {createPlanetDetailPack,planPlanetDetail} from '../env/browser/planet-detail-imagery.mjs';
import {planetImageryTileAt} from '../engine/world/planet-imagery-grid.mjs';

test('ordinary detail pack prepares catalog geometry once but evaluates every current view',()=>{
  const view={latitude:46.5,longitude:9.5,height:3000},tile=planetImageryTileAt(46.5,9.5,12);
  let reads=0;
  const entry={get latitude(){reads++;return 46.5;},longitude:9.5,zoom:12,key:tile.key,
    file:`tiles/12/${tile.x}/${tile.y}.png`};
  const catalog={version:1,status:'partial-source-integration',tiles:[entry]};
  const pack=createPlanetDetailPack({catalog,fetch:()=>{throw Error('Planning must not fetch');}});
  try{
    const preparedReads=reads;
    assert.ok(preparedReads>0);
    for(let i=0;i<120;i++)assert.ok(pack.plan({key:'parent'},view));
    assert.equal(reads,preparedReads);
    assert.equal(pack.plan({key:'parent'},{...view,allowDetail:false}),null);
    assert.equal(pack.plan({key:'parent'},{...view,height:20001}),null);
    assert.deepEqual(pack.plan({key:'new-parent'},view),planPlanetDetail({key:'new-parent'},view,catalog));
  }finally{pack.dispose();}
});
