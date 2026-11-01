import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {join,resolve,relative,basename} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {stageSolarSkyComparison} from '../tools/stage-solar-sky-comparison.mjs';
test('Solar QA staging preserves ordinary documents/info/assets and refuses dirty or conflicting bundles',async()=>{
  const root=await mkdtemp(join(tmpdir(),'air-solar-stage-'));
  try{
    const source=join(root,'source'),served=join(root,'served');
    await mkdir(join(source,'ground'),{recursive:true});await mkdir(join(served,'ground'),{recursive:true});
    const info={revision:'a'.repeat(40),dirty:false},names=[];
    for(const [prefix,ext]of [['app','js'],['character','js'],['styles','css']]){
      const bytes=prefix+' fixture',name=prefix+'.'+createHash('sha256').update(bytes).digest('hex').slice(0,10)+'.'+ext;
      names.push(name);await writeFile(join(source,name),bytes);
    }
    await writeFile(join(source,'build-info.json'),JSON.stringify(info));
    await writeFile(join(source,'ground/index.html'),'<base href="/">'+names.map(n=>'<script src="'+n+'"></script>').join(''));
    const ordinary=['index.html','ground/index.html','build-info.json'];
    for(const name of ordinary)await writeFile(join(served,name),'ordinary '+name);
    const receipt=await stageSolarSkyComparison(source,served);assert.equal(receipt.files.length,3);
    for(const name of ordinary)assert.equal(await readFile(join(served,name),'utf8'),'ordinary '+name);
    assert.equal(await readFile(join(served,receipt.route),'utf8'),await readFile(join(source,'ground/index.html'),'utf8'));
    const observed=await stageSolarSkyComparison(source,served,{reliefObserver:true});
    const observedHtml=await readFile(join(served,observed.route),'utf8');
    assert.ok(observedHtml.indexOf(observed.observer.name)<observedHtml.indexOf(names[0]));
    assert.equal(createHash('sha256').update(await readFile(join(served,observed.observer.name))).digest('hex'),observed.observer.sha256);
    for(const name of ordinary)assert.equal(await readFile(join(served,name),'utf8'),'ordinary '+name);
    await writeFile(join(source,'build-info.json'),JSON.stringify({...info,dirty:true}));
    await assert.rejects(stageSolarSkyComparison(source,served),/Clean source/);
    await writeFile(join(source,'build-info.json'),JSON.stringify(info));await writeFile(join(served,names[0]),'different');
    await assert.rejects(stageSolarSkyComparison(source,served),/Refuse to replace/);
  }finally{
    const target=resolve(root),inside=relative(resolve(tmpdir()),target);
    assert.ok(inside&&!inside.startsWith('..')&&basename(target).startsWith('air-solar-stage-'));
    await rm(target,{recursive:true,force:true});
  }
});
