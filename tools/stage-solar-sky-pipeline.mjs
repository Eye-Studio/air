import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {decodeSolarLeafWorkload} from './candidates/solar-leaf-workload.mjs';
import {applySolarSkyBodyDirectionalSource} from './candidates/solar-sky-body-directional.mjs';
const [input,output,...extra]=process.argv.slice(2);
if(!input||!output||extra.length)throw Error('Expected captured packet and pipeline fixture JSON');
const stored=await readFile(resolve(input));
const bytes=input.endsWith('.gz')?gunzipSync(stored,{maxOutputLength:128*1024*1024}):stored;
const packet=await decodeSolarLeafWorkload(new Uint8Array(bytes));
const context={window:{}};vm.createContext(context);
vm.runInContext(await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),context);
const source=new TextDecoder('utf-8',{fatal:true}).decode(packet.sections.solar);
const candidate=applySolarSkyBodyDirectionalSource(source,context.window.EngineWgslModuleSelector.functionRange);
await writeFile(resolve(output),JSON.stringify({passes:[{id:'captured-solar',entryPoint:'specularMain',code:source},
 {id:'sky-body-only-directional',entryPoint:'specularMain',code:candidate}]}));
const sha=s=>createHash('sha256').update(s).digest('hex');
console.log(JSON.stringify({original:{bytes:Buffer.byteLength(source),sha256:sha(source)},candidate:{bytes:Buffer.byteLength(candidate),sha256:sha(candidate)},
 scope:'Exact full Solar pipeline creation only; no resource binding/dispatch/image/FPS acceptance'}));
