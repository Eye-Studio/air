import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildCharacterSkinningFixture } from './character-skinning-fixture.mjs';
import { supportCase } from './character-support-fixture.mjs';

export async function buildCharacterPoseChainFixture(mode = 'authored-idle', control = 'none') {
  if (!['none','wrong-lamp','omit-skin','reversed','stale-valid','stale-reject'].includes(control)) throw new Error('Unknown chain control');
  const root = fileURLToPath(new URL('..',import.meta.url));
  const fixture = await buildCharacterSkinningFixture(root,mode);
  const poseEpoch = 17;
  for (const c of fixture.cases) {
    const skinParams = new Float32Array(Uint32Array.from(c.bindings[2]).buffer);
    skinParams[37] = poseEpoch; c.bindings[2] = Array.from(new Uint32Array(skinParams.buffer));
    for (let i = 3; i < c.expected.length; i += 8) c.expected[i] = poseEpoch;
    const count = c.expected.length/8, model = new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,1.25,-.25,-2,1]);
    const supported = supportCase(c.name,Float32Array.from(c.expected),model,[0,1,0],0,true,
      fixture.support_headlamp_index ?? count-1);
    // The CPU oracle is ONLY expected data. The runner connects actual skin GPU
    // output directly to support input, not this array or a second host upload.
    c.support = {params:supported.bindings[2],expected:supported.expected,
      groups:supported.stages[0].dispatch[0],before_skin:control==='reversed',
      omit_skin:control==='omit-skin'||control==='stale-valid'||control==='stale-reject'};
    c.support.params[25] = poseEpoch;
    for (let i = 0; i < c.support.groups; i++) c.support.expected[i*4+2] = poseEpoch;
    c.support.expected[c.support.expected.length-2] = poseEpoch;
    if (control === 'stale-valid' || control === 'stale-reject') {
      const posed = Float32Array.from(c.expected);
      for (let i = 3; i < posed.length; i += 8) posed[i] = poseEpoch-1;
      c.support.seed_pose = Array.from(new Uint32Array(posed.buffer));
      // Compare unchanged geometric values but leave old epochs in the pose
      // oracle, so failure MUST come from support, not pose-word verification.
      c.expected = Array.from(posed);
      if (control === 'stale-reject') {
        const rejected = [];
        for(let i=0;i<c.support.groups;i++) rejected.push(0,1,poseEpoch,0);
        rejected.push(...Array(20).fill(0),Math.fround(3.4028234663852886e38),0,poseEpoch,1);
        c.support.expected = rejected;
      }
    }
    if (control === 'wrong-lamp') c.support.expected[c.support.expected.length-8] += .1;
  }
  fixture.scope = 'Actual skin -> support GPU chain oracle; not production RHI, gameplay, history/reuse or FPS acceptance.';
  return fixture;
}

if(process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url) {
  const [out,mode,control] = process.argv.slice(2);
  if(!out) throw new Error('Usage: character-pose-chain-fixture.mjs fresh.json [mode] [control]');
  writeFileSync(resolve(out),JSON.stringify(await buildCharacterPoseChainFixture(mode,control)),{flag:'wx'});
}
