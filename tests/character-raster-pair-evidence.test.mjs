import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { createCharacterRasterPairFixture } from '../tools/character-raster-pair-fixture.mjs';
import { encodeCharacterRasterPairFixture, decodeCharacterRasterPairFixture } from '../tools/character-raster-pair-codec.mjs';
import { analyzeCharacterRasterPair } from '../tools/character-raster-pair-analysis.mjs';
import { analyzeRasterVertexPrecision, analyzeSharedRasterStreams } from '../tools/character-raster-vertex-analysis.mjs';
const prefix=new URL('../docs/evidence/character-raster-pair-',import.meta.url);
const load=suffix=>readFileSync(new URL(prefix.href+suffix));
const pins=JSON.parse(load('pins-v5-20261105.json')),saved=JSON.parse(load('analysis-v5-20261105.json'));
const sha=b=>createHash('sha256').update(b).digest('hex');

test('actual authored raster isolates submicron pose differences without waiving canonical pixel gates',async()=>{
  const bytes=gunzipSync(load('report-v5-20261105.json.gz'));
  assert.equal(sha(bytes),pins.report);
  assert.equal(sha(gunzipSync(load('bundle-v5-20261105.mjs.gz'))),pins.bundle);
  for(const[path,hash]of Object.entries(pins.sourceLfSha256))assert.equal(sha(readFileSync(new URL('../'+path,import.meta.url),'utf8').replace(/\r\n/g,'\n')),hash);
  // Reproduce from tracked authored assets; do not commit another 9MiB copy of
  // a deterministic fixture. Original CPU matrices are retained by the builder.
  const packed=encodeCharacterRasterPairFixture(await createCharacterRasterPairFixture());
  assert.equal(sha(JSON.stringify(packed)),pins.input);
  const fixture=decodeCharacterRasterPairFixture(packed),report=JSON.parse(bytes);
  const result={raster:await analyzeCharacterRasterPair(report,pins.input),
    vertices:await analyzeRasterVertexPrecision(report,fixture,pins.input),sharedStreams:await analyzeSharedRasterStreams(report,pins.input)};
  assert.deepEqual(result,saved);
  assert.equal(result.raster.rasterPairPassed,false);
  assert.equal(result.raster.occludedPixels,49);
  assert.equal(result.raster.cases.reduce((n,c)=>n+c.parity.failures,0),26);
  assert.ok(result.raster.cases.every(c=>c.parity.coverage===0&&c.exactFallback));
  assert.ok(result.raster.controls.every(c=>c.rejected));
  assert.ok(result.vertices.cases.every(c=>c.positions.maxL2<7.2e-7&&c.normals.maxL2<2.5e-7));
  assert.equal(result.sharedStreams.sharedStreamsExact,true);
  assert.equal(result.sharedStreams.canonicalCpuEquivalence,false);
  assert.equal(result.sharedStreams.defaultAccepted,false);
  assert.equal(result.sharedStreams.performanceAccepted,false);
});
