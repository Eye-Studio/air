import { mkdir, writeFile, copyFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// Private local overlay of the exact published app; no build, asset cook or deployment.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const target = process.argv[2] && resolve(process.argv[2]);
if (!target) throw Error('Explicit private HTTPS staging directory required');
await mkdir(target, { recursive: true });
const origin = 'https://airengine.tech/';
const fetchText = async name => {
  const response = await fetch(new URL(name, origin));
  if (!response.ok) throw Error(`${name}: ${response.status}`);
  return response.text();
};
const html = await fetchText('ground/');
const app = html.match(/<script src="(app\.[0-9a-f]+\.js)" defer><\/script>/)?.[1];
const character = html.match(/<script type="module" src="(character\.[0-9a-f]+\.js)"><\/script>/)?.[1];
if (app !== 'app.229a0e180e.js' || character !== 'character.ad414e9e11.js') throw Error('Published runtime changed: requalify overlay');
for (const name of [app, character]) {
  const text = await fetchText(name);
  if (!name.includes(createHash('sha256').update(text).digest('hex').slice(0, 10))) throw Error(`Content hash mismatch ${name}`);
  await writeFile(resolve(target, name), text);
}
await copyFile(resolve(root, 'shaders/webgpu/rough-reflection-rate.mjs'), resolve(target, 'rough-reflection-rate.mjs'));
const bootstrap = `import {applyRoughReflectionRate} from './rough-reflection-rate.mjs';
const candidate=new URLSearchParams(location.search).get('roughReflectionRate')==='1';
const status=document.createElement('pre');status.id='roughSamplingStatus';
status.style.cssText='position:fixed;top:125px;right:8px;z-index:100;background:#111e;color:#eee;font:11px monospace;max-width:420px;white-space:pre-wrap';
document.body.append(status);let builder,selected=0;
const report=()=>{status.textContent=JSON.stringify({private:true,app:'${app}',candidate,selected,
acceptance:candidate&&selected===0?'UNSELECTED: reject candidate evidence':'Graph selection witnessed; image/cost still unaccepted',
scope:'Not public; quality and cost unaccepted'},null,2);};report();
Object.defineProperty(window,'EngineSpecularTransportBuilder',{configurable:true,get:()=>builder,set(value){
  builder=Object.freeze({...value,compactOpaqueSpecularTransport(graph){
    const compact=value.compactOpaqueSpecularTransport(graph);selected++;report();
    return candidate?applyRoughReflectionRate(compact,value.functionRange):compact;
  }});
}});
try{
  await new Promise((resolve,reject)=>{const script=document.createElement('script');script.src=new URL('./${app}',import.meta.url).href;script.onload=resolve;script.onerror=reject;document.body.append(script);});
  await import('./${character}');
}catch(error){status.textContent='FAILED '+error.stack;console.error(error);}
`;
await writeFile(resolve(target, 'bootstrap.mjs'), bootstrap);
const overlay = html.replace(`<script src="${app}" defer></script>`, '<script type="module">import(new URL(\'./bootstrap.mjs\',location.href).href)</script>')
  .replace(`<script type="module" src="${character}"></script>`, '');
if (overlay === html || !overlay.includes('bootstrap.mjs')) throw Error('Overlay anchors drift');
await writeFile(resolve(target, 'index.html'), overlay);
console.log(JSON.stringify({ target, app, character, htmlSHA256: createHash('sha256').update(html).digest('hex'),
  overlaySHA256: createHash('sha256').update(overlay).digest('hex') }, null, 2));
