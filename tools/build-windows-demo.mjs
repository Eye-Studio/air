import { spawnSync } from 'node:child_process';
import { mkdir, writeFile, realpath, lstat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
export function windowsBindgenArguments(include) {
  const directories=typeof include==='string'?include.split(';').filter(Boolean):[];
  if(!directories.length || directories.length>64 || directories.some(value=>!path.win32.isAbsolute(value)
    || value.length>4096 || /["\x00-\x1f]/.test(value))) throw Error('MSVC developer INCLUDE directories required for bindgen');
  return {directories,args:['--target=x86_64-pc-windows-msvc',...directories.map(value=>`-isystem "${value.replaceAll('\\','/')}"`)].join(' ')};
}
export function windowsDemoBuildPlan(inherited = {}, sourceRoot = root) {
  if (Object.entries(inherited).some(([key,value])=>value && (
    /^(RUSTFLAGS|CARGO_ENCODED_RUSTFLAGS|CL|_CL_)$/.test(key.toUpperCase())
    || /^(?:(?:HOST|TARGET)_)?(?:CFLAGS|CXXFLAGS|CPPFLAGS)(_|$)/.test(key.toUpperCase())))) {
    throw Error('Static CRT demo requires reviewed compiler flags, not inherited overrides');
  }
  const env = { ...inherited };
  for (const key of Object.keys(env)) {
    if (/^CMAKE_(TOOLCHAIN_FILE|GENERATOR|MAKE_PROGRAM)(_|$)/.test(key.toUpperCase())
      || /^(HOST|TARGET)_CMAKE_(TOOLCHAIN_FILE|GENERATOR|MAKE_PROGRAM)$/.test(key.toUpperCase())
      || /^BINDGEN_EXTRA_CLANG_ARGS(?:_|$)/.test(key.toUpperCase())) delete env[key];
  }
  Object.assign(env, { CARGO_ENCODED_RUSTFLAGS: '-C\x1ftarget-feature=+crt-static',
    CMAKE_GENERATOR: 'Ninja', CARGO_BUILD_JOBS: '2', CMAKE_BUILD_PARALLEL_LEVEL: '2' });
  return { target:'x86_64-pc-windows-msvc', env,
    args:['build','--locked','--offline','--manifest-path',path.join(sourceRoot,'native/Cargo.toml'),
      '--release','--bin','gl-native','--features','native-jolt','--target','x86_64-pc-windows-msvc','--message-format=json'] };
}

export async function buildWindowsDemo(output) {
  if(process.platform!=='win32') throw Error('Actual Windows demo linking requires Windows MSVC');
  const plan=windowsDemoBuildPlan(process.env), workspace=await realpath(root);
  output=path.resolve(output);
  const relative=path.relative(path.join(workspace,'.air-agents'),output);
  if(!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw Error('New demo output must be inside workspace .air-agents');
  let cursor=workspace;
  for(const part of path.relative(workspace,output).split(path.sep)) {
    cursor=path.join(cursor,part);
    if(existsSync(cursor)) {
      const stat=await lstat(cursor);
      if(stat.isSymbolicLink() || !stat.isDirectory()) throw Error('Linked/non-directory build output ancestor');
    }else await mkdir(cursor);
  }
  // Exclusive marker means a repeated invocation cannot bless old logs/artifacts.
  await writeFile(path.join(output,'build-owner.json'),'{"kind":"air-static-crt-demo-build-v1"}\n',{flag:'wx'});
  if(!plan.env.LIBCLANG_PATH) throw Error('Set LIBCLANG_PATH to the installed host libclang directory');
  for(const command of ['cmake','ninja']) {
    const check=spawnSync(command,['--version'],{env:plan.env,windowsHide:true,encoding:'utf8',stdio:['ignore','pipe','pipe']});
    if(check.error || check.status!==0) throw Error(`${command} must be on the developer process PATH`);
  }
  const bindgen=windowsBindgenArguments(plan.env.INCLUDE);
  for(const directory of bindgen.directories) if(!(await lstat(directory)).isDirectory()) throw Error('Missing developer INCLUDE directory');
  for(const header of ['stdint.h','vcruntime.h','corecrt.h']) {
    if(!bindgen.directories.some(directory=>existsSync(path.join(directory,header)))) throw Error(`Missing developer SDK header ${header}`);
  }
  for(const suffix of [plan.target,plan.target.replaceAll('-','_')]) plan.env[`BINDGEN_EXTRA_CLANG_ARGS_${suffix}`]=bindgen.args;
  const result=spawnSync('cargo',plan.args,{cwd:workspace,env:plan.env,windowsHide:true,encoding:'utf8',
    maxBuffer:64*1024**2,stdio:['ignore','pipe','pipe']});
  await writeFile(path.join(output,'cargo-report.jsonl'),result.stdout||'',{flag:'wx'});
  await writeFile(path.join(output,'cargo-build.log'),result.stderr||String(result.error||''),{flag:'wx'});
  if(result.error || result.status!==0) throw Error(`Static CRT demo build failed; see ${output}/cargo-build.log`);
  return {cargoReport:path.join(output,'cargo-report.jsonl'),target:plan.target,
    staticCrtRequested:true,importsVerified:false,publicationReady:false};
}

if(process.argv[1] && import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href) {
  if(process.argv.length!==3) throw Error('Usage: node tools/build-windows-demo.mjs <new-workspace-.air-agents-output>');
  console.log(JSON.stringify(await buildWindowsDemo(process.argv[2]),null,2));
}
