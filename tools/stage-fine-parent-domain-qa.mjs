import { readFile, mkdir, writeFile, copyFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { appendFineParentTraceBounds } from '../engine/terrain/fine-parent-trace-bounds.mjs';
import { applyFineParentTraceBounds } from '../shaders/webgpu/fine-parent-trace-bounds.mjs';
import { FINE_PARENT_TRACE_WORDS } from '../engine/terrain/fine-parent-trace-contract.mjs';

const [input, output] = process.argv.slice(2);
if (![input, output].every(p => p && path.isAbsolute(p))) throw Error('Existing image fixture and NEW output absolute paths required');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const fixture = JSON.parse(await readFile(path.join(input, 'fixture.json')));
const canonical = await readFile(path.join(input, 'canonical.bin'));
const source = await readFile(path.join(input, 'limbWitnessImage.wgsl'), 'utf8');
const world = await readFile(path.join(input, 'limb-control.bin'));
if (sha(canonical) !== '2b58599e32c8809185b68192b77a98bfb0b542c03a35914b0428bae7e00933a9'
  || sha(source) !== '85eeac5e3af10da21b16e84bd16db1c53785bdad8c02ba445ed61976f59bd210'
  || sha(world) !== '5c835b5774c1c6869d2bacd0f2c5355c70f655f1be29c675f04a5aef2aae21e4'
  || fixture.width !== 480 || fixture.height !== 270 || fixture.radius !== 6371000) throw Error('Captured image inputs differ');
const words = new Float32Array(canonical.buffer.slice(canonical.byteOffset, canonical.byteOffset + canonical.byteLength));
const parent = decodeGlobalRelief(await readFile(new URL('../assets/world/terrain/global/relief-10min.airdem', import.meta.url))).gpuPacket(fixture.radius);
if (words[9] !== parent.length || Buffer.compare(canonical.subarray(64, parent.byteLength), Buffer.from(parent.buffer).subarray(64))) throw Error('Parent height identity differs');
const candidate = appendFineParentTraceBounds(words, parent, { radius: fixture.radius });
if (candidate.length !== words.length + FINE_PARENT_TRACE_WORDS) throw Error('Trailer shape');
const oldBits = new Uint32Array(words.buffer), newBits = new Uint32Array(candidate.buffer);
for (let i = 0; i < oldBits.length; i++) if (i !== 15 && oldBits[i] !== newBits[i]) throw Error('Canonical words other than pointer changed');
if (candidate[15] !== words.length) throw Error('Current payload pointer required');
const stale = candidate.slice(); stale.set(words);
const anchor = 'globalReliefField(uCamPos()+rd*row.z)';
if (source.split(anchor).length !== 2) throw Error('Actual-root diagnostic anchor');
const beforeSource = source.replace(anchor, 'select(0.0,globalReliefField(uCamPos()+rd*max(t,0.0)),t>=0.0)');
const afterSource = applyFineParentTraceBounds(beforeSource, { enabled: true });
if (applyFineParentTraceBounds(beforeSource) !== beforeSource) throw Error('Disabled source changed');
const maskRows = [[342,8,14877650],[130,14,14897914],[349,14,14880692],[129,15,14832624],[121,23,14837626],[360,25,14878024],[118,26,15095976],[366,32,14872340],[98,54,14863021],[90,70,14874826],[396,90,14867336],[79,107,14890368],[400,108,14840835],[401,115,14857549],[77,124,14894341],[402,126,14904253],[402,142,14857380],[77,145,14897894],[400,161,14859409],[79,162,14878278],[396,179,14896893],[85,186,14899297],[90,199,14862434],[388,201,14902804]];
const rays = maskRows.map(([x,y,t]) => ({ kind: 'captured-mask', x, y, words: [x+y*480,t,t,0] }));
for (const row of fixture.witnesses) rays.push({ kind: 'historical-fine', x: row[0]%480, y: Math.floor(row[0]/480), words: row });
for (let y=0;y<17;y++) for (let x=0;x<17;x++) {
  const px=Math.round(x*479/16),py=Math.round(y*269/16);
  rays.push({kind:'view-control',x:px,y:py,words:[px+py*480,0,0,0]});
}
await mkdir(output);
const write = (name, bytes) => writeFile(path.join(output,name),bytes,{flag:'wx'});
await write('before.bin',canonical);await write('after.bin',new Uint8Array(candidate.buffer));await write('stale.bin',new Uint8Array(stale.buffer));await write('world.bin',world);
await write('rays.bin',new Uint8Array(new Float32Array(rays.flatMap(r=>r.words)).buffer));
await write('before.wgsl',beforeSource);await write('after.wgsl',afterSource);
await write('fixture.json',JSON.stringify({scope:'Opt-in parent root-domain candidate; not ordinary image/FPS/native/default admission',
  count:rays.length,rays:rays.map(({kind,x,y})=>({kind,x,y})),canonicalHeightWordsUnchanged:true,changedHeaderWords:[15],
  beforeSha256:sha(canonical),afterSha256:sha(new Uint8Array(candidate.buffer)),worldSha256:sha(world),
  staleSha256:sha(new Uint8Array(stale.buffer)),shaders:{before:sha(beforeSource),after:sha(afterSource)},metadata:Array.from(candidate.subarray(words.length)),maxSteps:192}));
await copyFile(new URL('../tests/fine-parent-domain-gpu.html',import.meta.url),path.join(output,'index.html'));
console.log(JSON.stringify({output,count:rays.length,metadata:Array.from(candidate.subarray(words.length))}));
