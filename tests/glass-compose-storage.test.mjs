import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {buildGlassComposeStorageFixture} from '../tools/glass-compose-storage-fixture.mjs';

test('stored composition derives the unchanged algebra and keeps guarded indexed reads', async()=>{
  const {builder,result}=await loadRayTransport('glass');
  const main=builder.functionRange(result.files['glass-compose.wgsl'],'glassMain').text;
  assert.match(main,/continuationComposeStored\(recordIndex\)/);
  assert.doesNotMatch(main,/continuationCompose\(glassStageRecords/);
  const stored=builder.functionRange(result.helpersWGSL,'continuationComposeStored').text;
  assert.doesNotMatch(stored,/let leg =|record: GlassContinuationPixel/);
  assert.match(stored,/legIndex < u32\(glassStageRecords\[recordIndex\]\.base\.legCount\)/);
  assert.match(stored,/continuationComposeStoredLeg\(recordIndex, legIndex\)/);
  const fixture=await buildGlassComposeStorageFixture();
  for(const name of ['continuationCompose','continuationComposeLeg','continuationComposeStored','continuationComposeStoredLeg']){
    assert.ok(fixture.shader.includes(builder.functionRange(result.helpersWGSL,name).text));
  }
  assert.match(fixture.shader,/0x7fc01234u/);
  assert.match(fixture.shader,/omitted\.base\.legs\[0\]\.weight=0/);
});
