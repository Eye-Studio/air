import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {summarizeMs} from './rocket-idle-cpu-profile.mjs';

const cases=[[8,0,25],[0,0,0],[4,0,25],[8,3,25],[0,3,25],[4,1,25],[8,0,25],[4,2,0],[4,2.5,0],[4,2.75,0]];
const sha=b=>createHash('sha256').update(b).digest('hex');
export function getRocketSpecularLightCases(){return cases.map(row=>row.slice());}
function check(report,images,candidate){
  assert.equal(report.schema,1);assert.equal(report.diagnosticOnly,true);
  assert.equal(report.specularLocalShadowQueries,candidate);
  assert.deepEqual(report.cases,cases);assert.equal(report.states.length,cases.length);
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.diagnostics,[]);
  for(const [key,length]of [['lineLightP0',24],['lineLightP1',24],['lineLightMeta',16],['lineLightColors',24]]){
    assert.equal(report.packet[key].length,length);assert.ok(report.packet[key].every(Number.isFinite));
  }
  for(const [index,state]of report.states.entries()){
    assert.equal(state.index,index);
    assert.deepEqual([state.lineCount,state.shadowMode,state.headlampIntensity],cases[index]);
    assert.deepEqual(state.view,report.states[0].view);
    assert.equal(state.gpu.length,40);assert.equal(state.cpu.length,28);assert.equal(state.counters.length,28);
    for(const row of state.gpu){
      assert.ok(Number.isFinite(row.gpuFrameMs)&&row.gpuFrameMs>0);assert.equal(row.gpuPassTruncated,false);
      assert.ok(Number.isFinite(row.gpuPassMs['specular-tiled-light-transport']));
    }
    for(const row of state.cpu)for(const key of ['submitMs','fencedMs'])assert.ok(Number.isFinite(row[key])&&row[key]>=0);
    for(const row of state.counters)for(const key of ['buffers','textures','writeTextureCalls'])assert.equal(row[key],0);
    assert.equal(state.image.name,'specular-light-'+index);
    const bytes=images[state.image.name];assert.equal(bytes.length,1024*640*4);assert.equal(sha(bytes),state.image.sha256);
  }
  assert.ok(images['specular-light-0'].equals(images['specular-light-6']),'Repeated identical state must remain stable');
  const a=images['specular-light-0'],b=images['specular-light-1'];let changed=0;
  for(let i=0;i<a.length;i+=4)if(a[i]!==b[i]||a[i+1]!==b[i+1]||a[i+2]!==b[i+2])changed++;
  assert.ok(changed>100,'Active light image witness');
  return changed;
}

/** Sequential same-input fidelity and timing diagnostic, never an ABBAAB promotion gate. */
export function compareRocketSpecularLightControls(reference,candidate,referenceImages,candidateImages){
  const witnesses={reference:check(reference,referenceImages,false),candidate:check(candidate,candidateImages,true)};
  assert.deepEqual(candidate.packet,reference.packet);assert.deepEqual(candidate.states[0].view,reference.states[0].view);
  const states=candidate.states.map((state,index)=>{
    const name=state.image.name;
    assert.ok(candidateImages[name].equals(referenceImages[name]),'Canonical rawRGBA equality: '+name);
    const r=summarizeMs(reference.states[index].gpu.slice(12).map(x=>x.gpuFrameMs));
    const c=summarizeMs(state.gpu.slice(12).map(x=>x.gpuFrameMs));
    return{index,case:cases[index],exact:true,reference:r,candidate:c,
      medianRatio:c.medianMs/r.medianMs,p95Ratio:c.p95Ms/r.p95Ms};
  });
  return{witnesses,states,observedOverFivePercent:states.some(s=>s.medianRatio>1.05||s.p95Ratio>1.05),
    promotionAccepted:false,limits:'Sequential frozen pair-field controls; not paired performance, ordinary browser FPS, character receiver or all-world acceptance.'};
}
