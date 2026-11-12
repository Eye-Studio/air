import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
test('one static server process serves the configured address and loopback alias',async()=>{
  const root=await mkdtemp(join(tmpdir(),'air-listeners-')),reserve=createServer();reserve.listen(0,'127.0.0.1');await once(reserve,'listening');const port=reserve.address().port;await new Promise(resolve=>reserve.close(resolve));
  await writeFile(join(root,'index.html'),'same owner');
  const env={...process.env,AIR_LOCALHOST_ALIAS:'1'};for(const name of ['AIR_TLS_PFX','AIR_WORLD_DETAIL_ROOT','AIR_WORLD_POINT_ROOT'])delete env[name];
  const child=spawn(process.execPath,[fileURLToPath(new URL('../tools/static-server.mjs',import.meta.url)),root,String(port),'127.0.0.2'],{env,windowsHide:true,stdio:['ignore','pipe','pipe']});
  let log='',errors='';child.stdout.on('data',b=>log+=b);child.stderr.on('data',b=>errors+=b);const exit=once(child,'exit');
  try{
    const end=Date.now()+10000;while(!log.includes('127.0.0.1:')||!log.includes('127.0.0.2:')){assert.equal(child.exitCode,null,errors);assert.ok(Date.now()<end,'Listener startup timeout: '+errors);await new Promise(resolve=>setTimeout(resolve,25));}
    for(const host of ['127.0.0.1','127.0.0.2']){const response=await fetch('http://'+host+':'+port+'/');assert.equal(response.status,200);assert.equal(await response.text(),'same owner');}
  }finally{if(child.exitCode===null)child.kill();await exit;await rm(root,{recursive:true,force:true});}
});
