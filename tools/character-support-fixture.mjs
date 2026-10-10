import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildCharacterSkinningFixture } from './character-skinning-fixture.mjs';

const identity = () => new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
const words = array => Array.from(new Uint32Array(array.buffer, array.byteOffset, array.byteLength / 4));

// Independent CPU formulas from index.js: project all vertices, snap only upward,
// then transform the fixed selected headlamp vertex plus its normal offset.
export function supportCase(name, pose, model, up, target, grounded, headlampIndex) {
  const vertexCount = pose.length / 8, groupCount = Math.ceil(vertexCount / 64);
  const params = new Float32Array(32), ints = new Uint32Array(params.buffer);
  params.set(model); params.set([...up, Math.fround(target)], 16);
  ints.set([vertexCount, vertexCount, headlampIndex, groupCount], 20);
  ints[24] = grounded ? 1 : 0; params[28] = Math.fround(.07);
  const hx = model[0]*up[0]+model[1]*up[1]+model[2]*up[2];
  const hy = model[4]*up[0]+model[5]*up[1]+model[6]*up[2];
  const hz = model[8]*up[0]+model[9]*up[1]+model[10]*up[2];
  const ht = model[12]*up[0]+model[13]*up[1]+model[14]*up[2];
  const minima = new Float64Array(groupCount).fill(Infinity);
  for (let i = 0; i < vertexCount; i++) {
    const h = hx*pose[i*8]+hy*pose[i*8+1]+hz*pose[i*8+2]+ht;
    minima[i>>6] = Math.min(minima[i>>6], h);
  }
  const minHeight = Math.min(...minima);
  const delta = grounded ? Math.max(params[19]-minHeight,0) : 0;
  const final = model.slice();
  for (let i = 0; i < 3; i++) final[12+i] += up[i]*delta;
  const offset = params[28], h = headlampIndex * 8;
  const p = [pose[h]+pose[h+4]*offset, pose[h+1]+pose[h+5]*offset, pose[h+2]+pose[h+6]*offset];
  const lamp = [0,1,2].map(row => final[row]*p[0]+final[4+row]*p[1]+final[8+row]*p[2]+final[12+row]);
  const expected = [];
  for (const m of minima) expected.push(m,0,0,0);
  expected.push(...final,...lamp,0,minHeight,delta,0,0);
  return { name, bindings:[words(pose),[0,0,0,0],words(params)], expected,
    dispatch:[1,1,1], stages:[
      {entry_point:'characterSupportPartial',dispatch:[groupCount,1,1]},
      {entry_point:'characterSupportFinalize',dispatch:[1,1,1]},
    ] };
}

export async function buildCharacterSupportFixture(mode = 'small') {
  const cases = [];
  if (mode.startsWith('authored-')) {
    const root = fileURLToPath(new URL('..', import.meta.url));
    const fixture = await buildCharacterSkinningFixture(root, mode);
    const pose = Float32Array.from(fixture.cases[0].expected), model = identity();
    model[12] = 1.25; model[13] = -.25; model[14] = -2;
    const head = fixture.support_headlamp_index;
    if (!Number.isSafeInteger(head)) throw new Error('Missing rest-selected headlamp index');
    cases.push(supportCase(mode,pose,model,[0,1,0],0,true,head));
  } else if (mode === 'invalid') {
    for (const failure of ['position-poison','normal-poison','height-overflow','lamp-overflow']) {
      const pose = new Float32Array([0,0,0,0,0,1,0,0]), model = identity();
      const c = supportCase(failure,pose,model,[0,1,0],0,true,0);
      if (failure === 'position-poison') c.bindings[0][1] = 0x7fc01234;
      if (failure === 'normal-poison') c.bindings[0][4] = 0x7fc01234;
      if (failure === 'height-overflow') {
        const params = new Float32Array(Uint32Array.from(c.bindings[2]).buffer);
        params[5] = Math.fround(1e30); c.bindings[2] = words(params);
        const posed = new Float32Array(Uint32Array.from(c.bindings[0]).buffer);
        posed[1] = Math.fround(1e30); c.bindings[0] = words(posed);
      }
      if (failure === 'lamp-overflow') {
        const params = new Float32Array(Uint32Array.from(c.bindings[2]).buffer);
        params[0] = Math.fround(1e10); c.bindings[2] = words(params);
        const posed = new Float32Array(Uint32Array.from(c.bindings[0]).buffer);
        posed[4] = Math.fround(1e38); c.bindings[0] = words(posed);
      }
      const partialFails = failure !== 'lamp-overflow';
      c.expected = [0,partialFails ? 1 : 0,0,0,...Array(20).fill(0),
        partialFails ? Math.fround(3.4028234663852886e38) : 0,0,0,1];
      cases.push(c);
    }
  } else if (['small','arbitrary-up','negative','missing-final','reversed'].includes(mode)) {
    for (const count of [1,63,64,65,129]) {
      const pose = new Float32Array(count*8);
      for (let i = 0; i < count; i++) pose.set([Math.sin(i)*.5,Math.cos(i)*.8,i*.01,0,0,1,0,0],i*8);
      const model = identity(); model[0]=.8;model[2]=.6;model[8]=-.6;model[10]=.8;
      model[12]=2;model[13]=-.25;model[14]=-3;
      for (const [name,target,grounded] of [['snap',1,true],['no-snap',-10,true],['airborne',1,false]]) {
        const up = mode === 'arbitrary-up' ? Array(3).fill(Math.fround(1/Math.sqrt(3)))
          : [0,Math.fround(.6),Math.fround(.8)];
        cases.push(supportCase(`${name}-${count}`,pose,model,up,target,grounded,count-1));
      }
    }
    if (mode === 'negative') cases[0].expected[cases[0].expected.length-8] += .1;
    if (mode === 'missing-final') for (const c of cases) c.stages.pop();
    if (mode === 'reversed') for (const c of cases) c.stages.reverse();
  } else throw new Error('Unknown support fixture mode');
  return {entry_point:'characterSupportPartial',absolute_tolerance:1e-5,relative_tolerance:1e-6,cases,
    scope:'Independent CPU support oracle; sequential partial/final passes, not full skin/support GPU chain or gameplay/FPS acceptance.'};
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [out,mode='small'] = process.argv.slice(2);
  if (!out) throw new Error('Usage: character-support-fixture.mjs fresh.json [small|negative|authored-idle|authored-running|authored-jumping]');
  writeFileSync(resolve(out),JSON.stringify(await buildCharacterSupportFixture(mode)),{flag:'wx'});
}
