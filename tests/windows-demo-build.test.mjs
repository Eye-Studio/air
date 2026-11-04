import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {windowsDemoBuildPlan,windowsBindgenArguments} from '../tools/build-windows-demo.mjs';

test('static CRT applies to explicit MSVC target, optimized Jolt game, not host proc macros',()=>{
  const env={PATH:'preserve',CMAKE_TOOLCHAIN_FILE:'foreign',CMAKE_TOOLCHAIN_FILE_x86_64_pc_windows_msvc:'foreign',
    HOST_CMAKE_TOOLCHAIN_FILE:'foreign',host_cmake_generator:'foreign'};
  const before=JSON.stringify(env),plan=windowsDemoBuildPlan(env);
  assert.equal(plan.target,'x86_64-pc-windows-msvc');
  assert.equal(plan.args[plan.args.indexOf('--target')+1],plan.target);
  assert.equal(plan.args[plan.args.indexOf('--bin')+1],'gl-native');
  assert.ok(plan.args.includes('--release'));
  assert.ok(plan.args.includes('native-jolt'));
  assert.deepEqual(plan.env.CARGO_ENCODED_RUSTFLAGS.split('\x1f'),['-C','target-feature=+crt-static']);
  assert.equal(plan.env.CARGO_BUILD_JOBS,'2');
  assert.equal(plan.env.PATH,'preserve');
  assert.equal('CMAKE_TOOLCHAIN_FILE' in plan.env,false);
  assert.equal('CMAKE_TOOLCHAIN_FILE_x86_64_pc_windows_msvc' in plan.env,false);
  assert.equal('HOST_CMAKE_TOOLCHAIN_FILE' in plan.env,false);
  assert.equal('host_cmake_generator' in plan.env,false);
  assert.equal(JSON.stringify(env),before);
});
test('conflicting runtime compiler flags fail before a build',()=>{
  for(const env of [{RUSTFLAGS:'-Cfoo'},{CARGO_ENCODED_RUSTFLAGS:'x'},{CL:'/MD'},
    {_CL_:'/MD'},{CXXFLAGS:'/MD'},{CFLAGS_x86_64_pc_windows_msvc:'/MD'},
    {HOST_CXXFLAGS:'/MD'},{TARGET_CFLAGS:'/MD'},{host_cxxflags:'/MD'},{rustflags:'bad'}]) {
    assert.throws(()=>windowsDemoBuildPlan(env),/reviewed compiler flags/);
  }
});
test('Jolt CMake explicitly tracks Cargo crt-static, not a hardcoded platform default',()=>{
  const source=readFileSync(new URL('../native/vendor/joltc-sys/build.rs',import.meta.url),'utf8');
  assert.match(source,/CARGO_CFG_TARGET_FEATURE/);
  assert.match(source,/config\.static_crt\(static_crt\)/);
  assert.match(source,/USE_STATIC_MSVC_RUNTIME_LIBRARY/);
  assert.match(source,/cargo:rerun-if-changed=JoltC/);
  const cmake=readFileSync(new URL('../native/vendor/joltc-sys/JoltC/CMakeLists.txt',import.meta.url),'utf8');
  assert.ok(cmake.indexOf('project(JoltC')<cmake.indexOf('cmake_dependent_option(USE_STATIC_MSVC_RUNTIME_LIBRARY'));
  assert.ok(cmake.indexOf('set(CMAKE_MSVC_RUNTIME_LIBRARY')<cmake.indexOf('add_library(joltc'));
});
test('bindgen headers are explicit absolute SDK inputs, not guessed from the newest VS installation',()=>{
  const plan=windowsBindgenArguments('C:\\VS Tools\\include;C:\\SDK\\ucrt');
  assert.match(plan.args,/--target=x86_64-pc-windows-msvc/);
  assert.match(plan.args,/-isystem "C:\/VS Tools\/include"/);
  assert.equal(plan.directories.length,2);
  for(const value of [undefined,'','relative/include','C:\\SDK"\\include','C:\\SDK\n\\include']) assert.throws(()=>windowsBindgenArguments(value));
});
