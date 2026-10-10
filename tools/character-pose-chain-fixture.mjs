import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildCharacterSkinningFixture } from './character-skinning-fixture.mjs';
import { supportCase } from './character-support-fixture.mjs';

export async function buildCharacterPoseChainFixture(mode = 'authored-idle', control = 'none') {
  if (!['none','wrong-lamp','omit-skin','reversed','stale-valid'].includes(control)) throw new Error('Unknown chain control');
  const root = fileURLToPath(new URL('..',import.meta.url));
  const fixture = await buildCharacterSkinningFixture(root,mode);
  for (const c of fixture.cases) {
    const count = c.expected.length/8, model = new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,1.25,-.25,-2,1]);
    const supported = supportCase(c.name,Float32Array.from(c.expected),model,[0,1,0],0,true,
      fixture.support_headlamp_index ?? count-1);
    // The CPU oracle is ONLY expected data. The runner connects actual skin GPU
    // output directly to support input, not this array or a second host upload.
    c.support = {params:supported.bindings[2],expected:supported.expected,
      groups:supported.stages[0].dispatch[0],before_skin:control==='reversed',
      omit_skin:control==='omit-skin'||control==='stale-valid'};
    if (control === 'stale-valid') {
      const posed = Float32Array.from(c.expected);
      c.support.seed_pose = Array.from(new Uint32Array(posed.buffer));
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
