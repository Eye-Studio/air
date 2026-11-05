import { readFile,writeFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { createCharacterRasterPairFixture } from './character-raster-pair-fixture.mjs';
import { encodeCharacterRasterPairFixture,decodeCharacterRasterPairFixture } from './character-raster-pair-codec.mjs';
import { analyzeCharacterRasterPair } from './character-raster-pair-analysis.mjs';
import { analyzeRasterVertexPrecision,analyzeSharedRasterStreams } from './character-raster-vertex-analysis.mjs';
import { diagnoseCharacterRasterConditioning } from './character-raster-conditioning.mjs';

const evidence = name => new URL('../docs/evidence/character-raster-pair-'+name,import.meta.url);
const sha = b => createHash('sha256').update(b).digest('hex');
export async function inspectRetainedRasterConditioning() {
  const pins=JSON.parse(await readFile(evidence('pins-v5-20261105.json')));
  const raw=gunzipSync(await readFile(evidence('report-v5-20261105.json.gz')));
  if(sha(raw)!==pins.report)throw Error('Retained raster report hash mismatch');
  const wire=encodeCharacterRasterPairFixture(await createCharacterRasterPairFixture());
  if(sha(JSON.stringify(wire))!==pins.input)throw Error('Regenerated authored input hash mismatch');
  const report=JSON.parse(raw),fixture=decodeCharacterRasterPairFixture(wire);
  await analyzeCharacterRasterPair(report,pins.input);
  await analyzeRasterVertexPrecision(report,fixture,pins.input);
  await analyzeSharedRasterStreams(report,pins.input);
  const diagnosis=diagnoseCharacterRasterConditioning(report,fixture);
  const pixels=diagnosis.rows.flatMap(row=>row.pixels),supported=pixels.filter(p=>p.matches[0]?.score<3e-6);
  return {...diagnosis,reportSha256:pins.report,summary:{geometryFailures:pixels.length,
    // Explanatory fit, not a replacement image gate or tolerance waiver.
    closeQuantizationFits:supported.length,unresolved:pixels.length-supported.length,
    supportedAltitudeRange:supported.length?[Math.min(...supported.map(p=>p.matches[0].altitude)),Math.max(...supported.map(p=>p.matches[0].altitude))]:null}};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  const output=process.argv[2];
  if(!output)throw Error('Usage: node tools/inspect-character-raster-conditioning.mjs OUTPUT_JSON');
  const result=await inspectRetainedRasterConditioning();
  await writeFile(output,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify(result.summary));
}
