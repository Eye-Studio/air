// Builds an isolated current trace stage; never relabels the historical GBuffer.
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { readCaptureMetadata,validateMetadata } from './dawn-capture-compile.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { CURRENT_SPECULAR_PARAMS } from './current-specular-capture.mjs';

export const RETAINED_PRIMARY_CAPTURE = 'bedb82a5c29a9902aed0dd931e0006b9ff75cfb18a15ad23937730e2ca50d68b';
export const RETAINED_PRIMARY_SOURCE = 'cfd6712d96424c3a52543adaab33dbb6ba498e6f17d781de07f30f1d02ee6b78';
export function buildRetainedPrimaryStage(metadata,host) {
  const captured=validateMetadata(metadata,'specularSolarLighting');
  const frame=metadata.frame;
  if(frame?.viewWidth!==788||frame.viewHeight!==559||frame.targetWidth!==788
      ||frame.targetHeight!==559||frame.viewOffsetX!==0||frame.viewSlot!==0)throw Error('Exact retained mono view required');
  const code=host.manifest.buildRayPassWGSL(host.ray,'trace',CURRENT_SPECULAR_PARAMS);
  const sourceSha256=createHash('sha256').update(code).digest('hex');
  if(sourceSha256!==RETAINED_PRIMARY_SOURCE)throw Error('Current Primary source drift; requalify deliberately');
  const primary={entries:['rgba32float','rgba16float','rgba16float','rgba16float'].map((format,binding)=>
    ({binding,visibility:4,storageTexture:{access:'write-only',format,viewDimension:'2d'}}))};
  return {schemaVersion:1,kind:'isolated-primary-from-retained-scene',captureSha256:RETAINED_PRIMARY_CAPTURE,
    code,sourceSha256,entryPoint:'traceMain',
    bindGroups:[structuredClone(captured.bindGroups[0]),primary],dispatch:[99,70,1],
    width:788,height:559,ordinaryFrame:false,performanceAccepted:false,fps:null,
    historicalGBufferIsOracle:false};
}
export async function main(args){
  if(args.length!==2)throw Error('Usage: CURRENT_CAPTURE NEW_STAGE_JSON');
  const {metadata}=await readCaptureMetadata(args[0],'specularSolarLighting');
  const stage=buildRetainedPrimaryStage(metadata,await loadRayTransport('specular'));
  await writeFile(args[1],JSON.stringify(stage)+'\n',{flag:'wx'});
  console.log(JSON.stringify({sourceSha256:stage.sourceSha256,dispatch:stage.dispatch,ordinaryFrame:false,fps:null}));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
  main(process.argv.slice(2)).catch(error=>{console.error(error);process.exitCode=1;});
