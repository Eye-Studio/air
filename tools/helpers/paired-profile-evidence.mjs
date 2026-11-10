import assert from 'node:assert/strict';
import {summarizeRegionalProfile} from './regional-profile.mjs';

export async function summarizePairedProfiles(rows,read,{original,candidate}){
  assert.equal(rows.length,512);
  assert.deepEqual([...new Set(rows.map(row=>row.variant))].sort(),[original,candidate].sort());
  const profiles={};
  for(const variant of [original,candidate]){
    const selected=rows.filter(row=>row.variant===variant);assert.equal(selected.length,256);
    const names=new Map();
    const canonical=selected.map(row=>{
      const file=`queued-profile-${row.terrain}-${row.sample}-${row.profile?'stages':'grouped'}.bin`;
      assert.equal(row.file,`queued-profile-${row.terrain}-${row.sample}-${variant}-${row.profile?'stages':'grouped'}.bin`);
      assert.ok(!names.has(file));names.set(file,row.file);return {...row,file};
    });
    profiles[variant]=await summarizeRegionalProfile(canonical,file=>read(names.get(file)),
      {samples:64,warmup:16,prefix:'queued-profile'});
  }
  return profiles;
}
