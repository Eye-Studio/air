import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {decodeSolarLeafWorkload} from './candidates/solar-leaf-workload.mjs';
import {buildSolarSurfaceReliefReplay} from './candidates/solar-surface-relief-replay.mjs';
import {assertSinglePointReliefPacket} from './candidates/single-point-relief-capability.mjs';
import {specializeSinglePointReliefSource} from './candidates/single-point-relief-source.mjs';

const [input,output,...extra]=process.argv.slice(2);
if(!input||!output||extra.length)throw Error('Expected actual captured packet and pipeline JSON');
const stored=await readFile(resolve(input));
const raw=input.endsWith('.gz')?gunzipSync(stored,{maxOutputLength:128*1024*1024}):stored;
const packet=await decodeSolarLeafWorkload(new Uint8Array(raw));
const replay=await buildSolarSurfaceReliefReplay(packet);
const view=new DataView(replay.relief.buffer,replay.relief.byteOffset,replay.relief.length);
const floats=new Float32Array(replay.relief.length/4);
for(let i=0;i<floats.length;i++)floats[i]=view.getFloat32(i*4,true);
const capability=assertSinglePointReliefPacket(floats);
const context={window:{}};vm.createContext(context);
vm.runInContext(await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),context);
const {functionRange,selectStageModuleSource}=context.window.EngineWgslModuleSelector;
const original=new TextDecoder('utf-8',{fatal:true}).decode(packet.sections.solar);
const code=selectStageModuleSource(specializeSinglePointReliefSource(original,functionRange),'specularMain');
await writeFile(resolve(output),JSON.stringify({passes:[{id:'single-point-v3-solar',entryPoint:'specularMain',code}]}));
const sha=s=>createHash('sha256').update(s).digest('hex');
console.log(JSON.stringify({capability,packetSHA256:sha(raw),original:{bytes:Buffer.byteLength(original),sha256:sha(original)},
 candidate:{bytes:Buffer.byteLength(code),sha256:sha(code)},
 scope:'Candidate-only full production Solar pipeline creation; previous unchanged original measured separately. Not dispatch/FPS or paired speedup.'}));
