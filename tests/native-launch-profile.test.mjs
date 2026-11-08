import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';

const launcher=fileURLToPath(new URL('../native/tools/run-native.ps1',import.meta.url));
const quote=s=>"'"+s.replaceAll("'","''")+"'";
const windows={skip:process.platform!=='win32',timeout:40000};

// Invoke the actual launcher and toolchain script. A PowerShell function shadows
// Cargo, and its reported executable is another harmless temporary PS script.
// Neither Cargo nor the native app can run through this harness.
async function invoke(parameters={},cargoExit=0,resourceRoot=null){
 const directory=await mkdtemp(join(tmpdir(),'air-native-profile-'));
 try{
  const log=join(directory,'cargo.jsonl'),launched=join(directory,'launched.txt'),result=join(directory,'result.json'),launchRoot=join(directory,'launch-root.txt');
  const executable=join(directory,'mock-native.ps1'),target=join(directory,'target');
  await writeFile(executable,`[IO.File]::AppendAllText(${quote(launched)}, "mock-launch\n")\n[IO.File]::WriteAllText(${quote(launchRoot)}, $env:AIR_RESOURCE_ROOT)\n$global:LASTEXITCODE = 0\n`);
  const inputs={NoJolt:true,CargoTargetDir:target,...parameters};
  const script=`
$ErrorActionPreference = 'Stop'
$global:LASTEXITCODE = 0
[Environment]::SetEnvironmentVariable('AIR_RESOURCE_ROOT',${resourceRoot===null?'$null':quote(resourceRoot)},'Process')
$names = @('PATH','LIBCLANG_PATH','CMAKE_GENERATOR','BINDGEN_EXTRA_CLANG_ARGS','CARGO_TARGET_DIR','AIR_RESOURCE_ROOT')
$before = @{}; foreach ($name in $names) { $before[$name] = [Environment]::GetEnvironmentVariable($name,'Process') }
function global:cargo {
    $record = @{ arguments = @($args); cwd = (Get-Location).Path; targetDir = $env:CARGO_TARGET_DIR; resourceRoot = $env:AIR_RESOURCE_ROOT }
    [IO.File]::AppendAllText(${quote(log)}, (($record | ConvertTo-Json -Compress) + [Environment]::NewLine))
    if ($args[0] -eq 'build') {
        @{ reason='compiler-artifact'; target=@{name='gl-native'}; executable=${quote(executable)} } | ConvertTo-Json -Compress
    }
    # Verify the launcher's finally restores every saved variable, even on error.
    foreach ($name in $names) { if ($name -ne 'AIR_RESOURCE_ROOT') { [Environment]::SetEnvironmentVariable($name,'mock-cargo-mutated','Process') } }
    $global:LASTEXITCODE = ${cargoExit}
}
$inputObject = ConvertFrom-Json ${quote(JSON.stringify(inputs))}
$parameters = @{}; foreach ($property in $inputObject.PSObject.Properties) { $parameters[$property.Name] = $property.Value }
$caught = $null
try { & ${quote(launcher)} @parameters } catch { $caught = $_.Exception.Message }
$code = $global:LASTEXITCODE; if ($caught) { $code = 1 }
$after = @{}; foreach ($name in $names) { $after[$name] = [Environment]::GetEnvironmentVariable($name,'Process') }
@{ code=$code; caught=$caught; before=$before; after=$after } | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath ${quote(result)} -Encoding UTF8
`;
  const child=spawnSync('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],
   {encoding:'utf8',timeout:15000,windowsHide:true});
  assert.ifError(child.error);assert.equal(child.status,0,child.stderr||child.stdout);
  const state=JSON.parse((await readFile(result,'utf8')).replace(/^\uFEFF/,''));
  const optional=async file=>readFile(file,'utf8').catch(error=>{if(error.code==='ENOENT')return '';throw error;});
  const calls=(await optional(log)).trim().split(/\r?\n/).filter(Boolean).map(JSON.parse);
  return {...state,calls,launched:await optional(launched),launchResourceRoot:await optional(launchRoot),target,requestedResourceRoot:resourceRoot};
 }finally{await rm(directory,{recursive:true,force:true});}
}
function restored(result){assert.deepEqual(result.after,result.before,'Toolchain process environment must be restored');}
function argumentsFor(result,command,release){
 assert.equal(result.code,0);assert.equal(result.calls.length,1);restored(result);
 const args=result.calls[0].arguments;assert.equal(args[0],command);assert.equal(args.includes('--release'),release);
 assert.equal(args.filter(a=>a==='--release').length,release?1:0);assert.ok(args.includes('--offline'));
 assert.ok(args.includes('--manifest-path'));assert.ok(args.includes('--no-default-features'));
 assert.equal(args.includes('native-jolt'),false);assert.equal(result.calls[0].targetDir,result.target);
 const expectedRoot=result.requestedResourceRoot||resolve(fileURLToPath(new URL('../',import.meta.url)));
 assert.equal(result.calls[0].resourceRoot,expectedRoot);
 if(result.launched)assert.equal(result.launchResourceRoot,expectedRoot);
 assert.equal(resolve(result.calls[0].cwd),resolve(fileURLToPath(new URL('../native/',import.meta.url))));
 return args;
}

test('launcher declares explicit validated profile without changing Dev/Jolt defaults',async()=>{
 const source=await readFile(launcher,'utf8');
 assert.match(source,/\[ValidateSet\('Dev', 'Release'\)\][\s\S]*?\[string\]\$BuildProfile = 'Dev'/);
 assert.match(source,/else \{ \$cargoArgs \+= @\('--features', 'native-jolt'\) \}/);
 assert.match(source,/Restore-NativeToolchainEnvironment \$saved/);
});

test('actual PowerShell forwards Dev/Release to build/check/test, preserving all no-launch modes',windows,async()=>{
 for(const profile of ['Dev','Release'])for(const [mode,command,required]of [
  ['BuildOnly','build',['--bin','gl-native','--message-format=json-render-diagnostics']],
  ['CheckOnly','check',['--all-targets']],['TestOnly','test',['--lib']],
 ]){
  const result=await invoke({BuildProfile:profile,[mode]:true});const args=argumentsFor(result,command,profile==='Release');
  for(const value of required)assert.ok(args.includes(value),`${profile}/${mode}: ${value}`);
  assert.equal(result.launched,'',`${mode} must never launch`);
 }
});

test('ordinary invocation still launches Cargo-reported executable; omitted profile stays Dev',windows,async()=>{
 const dev=await invoke();argumentsFor(dev,'build',false);assert.equal(dev.launched.trim(),'mock-launch');
 const release=await invoke({BuildProfile:'Release'});argumentsFor(release,'build',true);assert.equal(release.launched.trim(),'mock-launch');
});

test('invalid profile and conflicting modes reject before Cargo; Cargo failure restores environment without launch',windows,async()=>{
 for(const BuildProfile of ['Fast','', 'release --offline']){
  const result=await invoke({BuildProfile});assert.notEqual(result.code,0);assert.equal(result.calls.length,0);assert.equal(result.launched,'');restored(result);
 }
 const conflict=await invoke({BuildOnly:true,CheckOnly:true,BuildProfile:'Release'});
 assert.notEqual(conflict.code,0);assert.equal(conflict.calls.length,0);assert.equal(conflict.launched,'');restored(conflict);
 const failed=await invoke({BuildProfile:'Release'},7);
 assert.equal(failed.code,7);assert.equal(failed.calls.length,1);assert.ok(failed.calls[0].arguments.includes('--release'));
 assert.equal(failed.launched,'');restored(failed);
});

test('resource root defaults only when absent/empty and preserves explicit invalid roots through success/failure',windows,async()=>{
 const empty=await invoke({BuildOnly:true,BuildProfile:'Release'},0,'');
 argumentsFor(empty,'build',true);assert.equal(empty.launched,'');
 const explicit='Z:\\deliberately-missing-forest-assets';
 const success=await invoke({BuildProfile:'Release'},0,explicit);
 argumentsFor(success,'build',true);assert.equal(success.launched.trim(),'mock-launch');
 assert.equal(success.before.AIR_RESOURCE_ROOT,explicit);assert.equal(success.after.AIR_RESOURCE_ROOT,explicit);
 const failure=await invoke({CheckOnly:true,BuildProfile:'Release'},7,explicit);
 assert.equal(failure.code,7);assert.equal(failure.calls.length,1);assert.equal(failure.calls[0].resourceRoot,explicit);
 assert.equal(failure.launched,'');restored(failure);
});
