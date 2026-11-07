import { writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { capturedScene } from './body-query-dawn-qa.mjs';
import { buildRetainedPrimaryCamera } from './retained-primary-camera.mjs';
import { RETAINED_PRIMARY_CAPTURE,RETAINED_PRIMARY_SOURCE } from './retained-primary-stage.mjs';

export function createRetainedPrimaryBatchPlan(original) {
  const changed=buildRetainedPrimaryCamera(original);
  const view=(name,bytes)=>({name,uniformBytes:[...bytes],uniformSha256:createHash('sha256').update(bytes).digest('hex')});
  return {schemaVersion:1,kind:'retained-primary-camera-batch',captureSha256:RETAINED_PRIMARY_CAPTURE,
    sourceSha256:RETAINED_PRIMARY_SOURCE,camera:changed.manifest,
    views:[view('before',original),view('horizon',changed.bytes),view('after',original)],
    ordinaryFrame:false,performanceAccepted:false,fps:null};
}
export async function main(args){
  if(args.length!==2)throw Error('Usage: CURRENT_CAPTURE NEW_CAMERA_PLAN_JSON');
  const capture=await capturedScene(args[0],RETAINED_PRIMARY_CAPTURE,['group0:0']);
  const plan=createRetainedPrimaryBatchPlan(capture.buffers.get('group0:0'));
  await writeFile(args[1],JSON.stringify(plan)+'\n',{flag:'wx'});
  console.log(JSON.stringify({cameraHeight:plan.camera.cameraHeight,scope:plan.camera.scope,
    uniformSha256:plan.views.map(v=>v.uniformSha256),ordinaryFrame:false,fps:null}));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
  main(process.argv.slice(2)).catch(error=>{console.error(error);process.exitCode=1;});
