import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {loadRocketEvidence} from '../tests/helpers/rocket-evidence-cas.mjs';
import {readPointPairRhiEvidence} from './point-pair-rhi-evidence.mjs';
import {summarizePairedPasses} from './helpers/paired-pass-attribution.mjs';

export async function attributeFiniteAnglePasses(){
  const e=loadRocketEvidence(new URL('../docs/evidence/finite-angles-full-rhi-20261112/',import.meta.url),[]);
  const read=async n=>e.blob(e.archive.cases.rhi.files[n]);
  const verified=await readPointPairRhiEvidence('',{read,finiteAnglesRhi:true});
  const states=[];
  for(const state of verified.states){
    const frame=JSON.parse(await read('probe/frame-pair-'+state.name+'.json'));
    states.push(summarizePairedPasses(frame));
  }
  return {archive:e.manifest.sha256,accepted:verified.accepted,states,
    scope:'Offline pass-boundary attribution of rejected frozen RHI run; not new GPU work or hardware cause'};
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const r=await attributeFiniteAnglePasses();
  console.log(JSON.stringify({...r,states:r.states.filter(s=>['view-ground','sun-0-horizon'].includes(s.name))},null,2));
}
