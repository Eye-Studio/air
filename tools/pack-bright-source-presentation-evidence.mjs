import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import vm from 'node:vm';
import {zipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {decodeHalf} from './helpers/half-float.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const lf=s=>s.toString().replaceAll('\r\n','\n');

export async function verifyBrightSourcePresentation(read,{post=false}={}){
  assert.equal(typeof post,'boolean');
  const reports={};
  for(const variant of ['before','after']){
    const owner=JSON.parse(await read(variant+'/owner.json'));
    assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
    const report=JSON.parse(await read(variant+'/probe/report.json'));reports[variant]=report;
    assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);assert.deepEqual(report.size,[128,128]);
    assert.deepEqual(report.inputSize,[32,32]);assert.equal(report.results.length,16);
    for(const [name,pin]of Object.entries(report.pins)){
      assert.match(name,/^[\w.-]+$/);const bytes=await read(variant+'/probe/'+name);
      assert.equal(bytes.length,pin.bytes);assert.equal(sha(bytes),pin.sha256);
    }
    const factory=(await read(variant+'/probe/blit-factory.js')).toString();
    const context={window:{}};vm.runInNewContext(factory,context);
    for(const upscale of [false,true])assert.equal((await read(variant+'/probe/'+(upscale?'upscale':'linear')+'.wgsl')).toString(),
      context.window.EngineShaderChunks.webgpuBlit.createBlitWGSL({upscale}));
    if(variant==='after'||post)assert.equal(lf(factory),lf(await readFile(new URL('../shaders/webgpu/blit.js',import.meta.url))));
    else assert.equal(sha(Buffer.from(lf(factory))),'95107ec8dd8e3d8292c4647827b300bbaf896b6166f87e952562821cd6696117');
    if(post){
      const postFactory=(await read(variant+'/probe/post-factory.js')).toString();vm.runInNewContext(postFactory,context);
      assert.equal((await read(variant+'/probe/post.wgsl')).toString(),context.window.EngineShaderChunks.webgpuPost.createPostWGSL('rgba16float'));
      if(variant==='after')assert.equal(lf(postFactory),lf(await readFile(new URL('../shaders/webgpu/post.js',import.meta.url))));
      else assert.equal(sha(Buffer.from(lf(postFactory))),'5b6a861a234ee84e88040c973515cb2dddd7df7771174e545b6ef4fa0cd946e6');
      const values=new Float32Array(52);values[0]=32;values[1]=32;values[2]=1;values[3]=.35;values[8]=1;values[9]=1;
      values[14]=120;values[15]=-1;values[22]=1;values[24]=1;values[29]=1;values[38]=1;values[40]=1;values[45]=1;values[50]=32;values[51]=32;
      assert.ok((await read(variant+'/probe/post-frame.bin')).equals(Buffer.from(values.buffer)));
    }
    for(const result of report.results){
      const input=await read(variant+'/probe/'+result.kind+'-input.bin');assert.equal(input.length,32*32*8);
      for(let y=0;y<32;y++)for(let x=0;x<32;x++){
        const radius=Math.hypot(x+.5-16,y+.5-16),inside=result.kind==='finite-flat'?false:result.kind==='finite-line'?Math.abs(y+.5-16)<1.2:radius<5;
        const value=result.kind==='invalid-infinity-ring'&&radius>=5&&radius<6?0x7c00:
          inside?(result.kind==='maximum-finite-disk'?0x7bff:0x5ec0):0x4000;
        for(let c=0;c<4;c++)assert.equal(input.readUInt16LE(((y*32+x)*4+c)*2),c===3?0x3c00:value);
      }
      const pixels=await read(variant+'/probe/'+result.name+'-rgba.bin');assert.equal(pixels.length,128*128*4);
      let min=255,max=0,belowBackground=0;
      for(let i=0;i<pixels.length;i+=4){assert.equal(pixels[i+3],255);min=Math.min(min,pixels[i]);max=Math.max(max,pixels[i]);
        if(pixels[i]<210)belowBackground++;}
      assert.equal(result.min,min);assert.equal(result.max,max);assert.equal(result.belowBackground,belowBackground);
      if(variant==='after'||!post&&!result.kind.startsWith('invalid'))assert.equal(belowBackground,0);
      if(post&&variant==='after'){
        const hdr=await read(variant+'/probe/'+result.kind+'-post.bin');assert.ok(hdr.equals(input),'Binary-edge HDR stays inside its exact source range');
        for(let at=0;at<hdr.length;at+=2)assert.ok(Number.isFinite(decodeHalf(hdr.readUInt16LE(at))));
      }
    }
  }
  let identical=0;
  for(const result of reports.before.results){
    const other=reports.after.results.find(r=>r.name===result.name);assert.ok(other);
    assert.deepEqual([result.kind,result.upscale,result.aa],[other.kind,other.upscale,other.aa]);
    if(post?result.kind!=='finite-flat':result.kind.startsWith('invalid'))continue;
    const before=await read('before/probe/'+result.name+'-rgba.bin'),after=await read('after/probe/'+result.name+'-rgba.bin');
    assert.ok(before.equals(after),result.name);identical++;
  }
  if(post){
    assert.equal(identical,4);
    const counts=reports.before.results.map(r=>r.belowBackground);
    assert.deepEqual(counts,[528,220,592,220,1024,1024,1024,1024,528,220,592,220,0,0,0,0]);
    return {flatFramesIdentical:identical,beforeDarkPixels:counts,afterDarkPixels:reports.after.results.map(r=>r.belowBackground),
      scope:'Actual shared postMain sharpness35% -> blit/AA/upscale, all inputs finite; DOF/MB/history off. Not actual user view or FPS acceptance'};
  }
  assert.equal(identical,12);
  assert.deepEqual(reports.before.results.filter(r=>r.kind.startsWith('invalid')).map(r=>r.belowBackground),[1216,1118,0,94]);
  return {finiteFramesIdentical:identical,beforeInvalidDarkPixels:[1216,1118,0,94],afterInvalidDarkPixels:[0,0,0,0],
    scope:'Actual presentation-only neutral source proof; deliberate nonfinite input is NOT user-scene HDR diagnosis or DOF/whole-frame acceptance'};
}

async function pack(before,after,out,mode){
  assert.ok(mode===undefined||mode==='post','Unknown bright-source evidence mode');
  const roots={before,after},read=name=>{const [kind,...path]=name.split('/');return readFile(join(roots[kind],...path));};
  const summary=await verifyBrightSourcePresentation(read,{post:mode==='post'}),files={};
  for(const variant of ['before','after']){
    const report=JSON.parse(await read(variant+'/probe/report.json'));
    for(const name of ['owner.json','probe/report.json',...Object.keys(report.pins).map(name=>'probe/'+name)])files[variant+'/'+name]=await read(variant+'/'+name);
  }
  files['summary.json']=Buffer.from(JSON.stringify(summary));const archive=Buffer.from(zipSync(files,{level:9}));await mkdir(out);
  await writeFile(join(out,'gpu.zip'),archive,{flag:'wx'});
  const result={...summary,archiveBytes:archive.length,archiveSha256:sha(archive)};
  await writeFile(join(out,'summary.json'),JSON.stringify(result,null,2),{flag:'wx'});console.log(JSON.stringify(result));
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const [before,after,out,mode]=process.argv.slice(2);assert.ok(before&&after&&out);await pack(resolve(before),resolve(after),resolve(out),mode);
}
