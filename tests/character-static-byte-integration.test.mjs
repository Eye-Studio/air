import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../engine/character/index.js',import.meta.url),'utf8');
const begin=source.indexOf('async function loadFbx('),end=source.indexOf('\nlet locomotionMode',begin);
assert.ok(begin>0&&end>begin);
function fixture({loadError,parseError,...extra}={}){
  const events=[],bytes=new ArrayBuffer(8),result={};
  const loader={path:'',resourcePath:'',requestHeader:{},withCredentials:false,
    manager:{resolveURL(url){events.push(['resolve',url]);return url;},itemStart(url){events.push(['start',url]);},itemEnd(url){events.push(['end',url]);},itemError(url){events.push(['error',url]);}},
    parse(data,path){events.push(['parse',data,path]);if(parseError)throw parseError;return result;},...extra};
  const scope={modelBytes:{async load(url,options){events.push(['load',url,options]);if(loadError)throw loadError;return bytes;}},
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
