import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../engine/character/index.js',import.meta.url),'utf8');
const begin=source.indexOf('async function loadFbx('),end=source.indexOf('\nlet locomotionMode',begin);
assert.ok(begin>0&&end>begin);
function fixture({loadError,parseError,loadHook,...extra}={}){
  const events=[],bytes=new ArrayBuffer(8),result={};
  const loader={path:'',resourcePath:'',requestHeader:{},withCredentials:false,
    manager:{resolveURL(url){events.push(['resolve',url]);return url;},itemStart(url){events.push(['start',url]);},itemEnd(url){events.push(['end',url]);},itemError(url){events.push(['error',url]);}},
    parse(data,path){events.push(['parse',data,path]);if(parseError)throw parseError;return result;},...extra};
  const scope={modelBytes:{async load(url,options){events.push(['load',url,options]);if(loadHook)await loadHook(url,options);if(loadError)throw loadError;return bytes;}},
    THREE:{LoaderUtils:{extractUrlBase:url=>url.slice(0,url.lastIndexOf('/')+1)}}};
  const run=vm.runInNewContext(source.slice(begin,end)+'\nloadFbx',scope);
  return{loader,events,bytes,result,run};
}
test('FBX byte cache integration preserves resource/path/manager and request configuration',async()=>{
  for(const [options,expected]of [[{resourcePath:'textures/'},'textures/'],[{path:'models/'},'models/'],[{},'assets/']]){
    const f=fixture({...options,requestHeader:{Authorization:'test-only'},withCredentials:true});
    assert.equal(await f.run(f.loader,'assets/hero.fbx'),f.result);
    const request=f.events.find(e=>e[0]==='load');assert.equal(request[1],(options.path||'')+'assets/hero.fbx');
    assert.equal(request[2].headers.Authorization,'test-only');assert.equal(request[2].credentials,'include');
    assert.equal(f.events.find(e=>e[0]==='parse')[2],expected);
    assert.deepEqual(f.events.map(e=>e[0]),['resolve','start','load','parse','end']);
  }
});
test('FBX fetch/parse failures settle the loading manager exactly once',async()=>{
  for(const kind of ['loadError','parseError']){
    const error=Error(kind),f=fixture({[kind]:error});
    await assert.rejects(f.run(f.loader,'assets/hero.fbx'),reason=>reason===error);
    assert.equal(f.events.filter(e=>e[0]==='error').length,1);assert.equal(f.events.filter(e=>e[0]==='end').length,1);
  }
});
test('FBX byte fetch forwards scene AbortSignal to the static asset loader',async()=>{
  const controller=new AbortController(),f=fixture();
  await f.run(f.loader,'assets/hero.fbx',controller.signal);
  const request=f.events.find(e=>e[0]==='load');
  assert.equal(request[2].signal,controller.signal);
});
test('cancellation during byte I/O skips parse and allows an independent retry',async()=>{
  let gate;
  const blocked=new Promise(resolve=>{gate=resolve;});
  const controller=new AbortController();
  const f=fixture({loadHook:async()=>blocked});
  const pending=f.run(f.loader,'assets/hero.fbx',controller.signal);
  controller.abort();
  gate();
  const abort=await pending.catch(error=>error);
  assert.equal(abort?.name,'AbortError');
  assert.equal(f.events.some(e=>e[0]==='parse'),false);
  assert.equal(f.events.filter(e=>e[0]==='error').length,0);
  assert.equal(f.events.filter(e=>e[0]==='end').length,1);
  const retry=fixture();
  assert.equal(await retry.run(retry.loader,'assets/hero.fbx'),retry.result);
  assert.equal(retry.events.map(e=>e[0]),['resolve','start','load','parse','end']);
});
test('EngineCharacter exposes per-scene create without eager global readiness',()=>{
  assert.match(source,/window\.EngineCharacter = Object\.freeze\(\{/);
  assert.doesNotMatch(source,/window\.EngineCharacterReady\s*=/);
  assert.match(source,/create\(\{signal\}=\{\}\)/);
});
