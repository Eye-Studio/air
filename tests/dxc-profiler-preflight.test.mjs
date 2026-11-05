import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,access,rm,mkdir,realpath}from'node:fs/promises';
import {tmpdir}from'node:os';
import {join,relative,isAbsolute,basename}from'node:path';
import {fileURLToPath}from'node:url';
import {spawnSync}from'node:child_process';
const script=fileURLToPath(new URL('../tools/profile-dxc-hlsl.ps1',import.meta.url));
const supported=process.platform==='win32'&&spawnSync('pwsh',['-NoProfile','-Command','$PSVersionTable.PSVersion.Major'],{encoding:'utf8',windowsHide:true}).status===0;
test('PowerShell preflight validates exact requests without executing compiler or creating outputs',{skip:!supported},async()=>{
 const root=await mkdtemp(join(tmpdir(),'air-dxc-preflight-'));
 try{
  const source='float4 value;\n',compiler=join(root,'dxc.exe'),output=join(root,'output');
  // Empty executable fixture is never run; validation must return first.
  await writeFile(compiler,'');await writeFile(join(root,'specularSolarLighting.hlsl'),source);
  const request={schema:1,kind:'dx12-hlsl-request',sourceBytes:Buffer.byteLength(source),arguments:
   ['specularSolarLighting','-E','specularMain','-T','cs_6_7','-HV','2018','-no-warnings','-Ges','-Vd','-Zi','-Od']};
  const save=async value=>writeFile(join(root,'specularSolarLighting.request.json'),JSON.stringify(value));
  const run=out=>spawnSync('pwsh',['-NoProfile','-File',script,'-SourceDirectory',root,'-OutputDirectory',out,'-DxcPath',compiler,'-ValidateOnly'],{encoding:'utf8',windowsHide:true,timeout:10000});
  await save(request);const valid=run(output);assert.equal(valid.status,0,valid.stderr);await assert.rejects(access(output));
  for(const mutate of [r=>r.arguments.push('-Fo'),r=>r.arguments[2]='é'.repeat(2049),r=>r.arguments.push('-O3'),r=>r.sourceBytes++]){
   const changed=structuredClone(request);mutate(changed);await save(changed);const result=run(output);
   assert.notEqual(result.status,0);await assert.rejects(access(output));
  }
  await save(request);await mkdir(output);await writeFile(join(output,'keep.txt'),'unchanged');
  assert.notEqual(run(output).status,0);assert.equal(await readFile(join(output,'keep.txt'),'utf8'),'unchanged');
 }finally{
  const target=await realpath(root),base=await realpath(tmpdir()),within=relative(base,target);
  assert.ok(within&&!within.startsWith('..')&&!isAbsolute(within)&&basename(target).startsWith('air-dxc-preflight-'),'cleanup stays in the owned temporary fixture');
  await rm(target,{recursive:true,force:true});
 }
});
