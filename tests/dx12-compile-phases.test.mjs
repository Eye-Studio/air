import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';

const source = readFileSync(new URL('../native/vendor/wgpu-hal/src/dx12/device.rs', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const load = source.slice(source.indexOf('    fn load_shader('), source.indexOf('    pub fn raw_device('));
const compute = source.slice(source.indexOf('    unsafe fn create_compute_pipeline('), source.indexOf('    unsafe fn destroy_compute_pipeline('));
const compact = value => value.replace(/\s+/g, ' ').trim();
const ordered = (value, parts) => {
  let offset = 0;
  for (const part of parts) {
    const index = value.indexOf(part, offset);
    assert.notEqual(index, -1, `missing or out of order: ${part}`);
    offset = index + part.length;
  }
};

test('phase clocks and logs are opt-in on only the dedicated Info target', () => {
  assert.match(source, /fn air_compile_phase_enabled\(\) -> bool \{\s*std::env::var_os\("AIR_REPLAY_COMPILE_PHASES"\)\.as_deref\(\)\s*== Some\(std::ffi::OsStr::new\("1"\)\)\s*&& log::log_enabled!\(target: "air::compile_phase", log::Level::Info\)\s*\}/);
  assert.match(load, /let compile_phase_enabled = air_compile_phase_enabled\(\);/);
  assert.equal((load.match(/Option<Instant> = compile_phase_enabled\.then\(Instant::now\)/g) ?? []).length, 3);
  assert.match(compute, /let pso_create_start: Option<Instant> = air_compile_phase_enabled\(\)\.then\(Instant::now\);/);
  assert.doesNotMatch(load + compute, /Instant::now\(\)/);
  assert.equal(((load + compute).match(/log::info!\(target: "air::compile_phase",/g) ?? []).length, 4);
  assert.equal(((load + compute).match(/if let Some\(start\) = (?:hlsl_prepare|bytecode_compile|pso_create)_start/g) ?? []).length, 4);
  assert.equal(((load + compute).match(/start\.elapsed\(\)\.as_secs_f64\(\) \* 1000\.0/g) ?? []).length, 4);
});

test('HLSL preparation spans overrides, options, writer and entry lookup before compiler', () => {
  ordered(load, ['hlsl_prepare_start:', 'let frag_ep', 'process_overrides(', 'let needs_temp_options', 'hlsl::Writer::new', '.write(&module, &info, frag_ep.as_ref())', 'let ep_index', 'let raw_ep', 'let source_name', 'if let Some(start) = hlsl_prepare_start', 'air_compile_phase phase=hlsl_prepare stage={:?} elapsed_ms={:.3}', 'source_name, start.elapsed()', 'let result = if let Some(ref dxc_container)']);
});

test('each compiler call is bracketed and reported before returning its Result', () => {
  for (const compiler of ['dxc', 'fxc']) {
    assert.equal((load.match(new RegExp(`shader_compilation::compile_${compiler}\\(`, 'g')) ?? []).length, 1);
    const args = `self, &source, source_name, raw_ep, stage_bit, &full_stage, ${compiler === 'dxc' ? 'dxc_container, ' : ''}`;
    assert.ok(compact(load).includes(`let result = shader_compilation::compile_${compiler}( ${args});`));
    const call = load.indexOf(`let result = shader_compilation::compile_${compiler}(`);
    const start = load.lastIndexOf('let bytecode_compile_start:', call);
    const end = load.indexOf('\n            result', call);
    ordered(load.slice(start, end + 19), ['compile_phase_enabled.then(Instant::now);', `shader_compilation::compile_${compiler}(`, 'if let Some(start) = bytecode_compile_start', `air_compile_phase phase=bytecode_compile compiler=${compiler} stage={:?} elapsed_ms={:.3}`, 'source_name, start.elapsed()', '\n            result']);
  }
  assert.match(load, /let log_level = if result\.is_ok\(\) \{\s*log::Level::Info\s*\} else \{\s*log::Level::Error\s*\};/);
  assert.ok(load.trimEnd().endsWith('result\n    }'));
  assert.equal((load.match(/\.map_err\(/g) ?? []).length, 3);
  assert.equal((load.match(/\.ok_or\(/g) ?? []).length, 2);
});

test('PSO timing excludes shader loading and descriptor preparation, preserves cleanup and errors', () => {
  assert.equal((compute.match(/\.CreateComputePipelineState\(/g) ?? []).length, 1);
  assert.equal((compute.match(/self\.load_shader\(/g) ?? []).length, 1);
  const descriptor = compact(compute.slice(compute.indexOf('let pso_desc ='), compute.indexOf('let pso_create_start:')));
  assert.equal(descriptor, 'let pso_desc = Direct3D12::D3D12_COMPUTE_PIPELINE_STATE_DESC { pRootSignature: unsafe { borrow_optional_interface_temporarily(&desc.layout.shared.signature) }, CS: blob_cs.create_native_shader(), NodeMask: 0, CachedPSO: Direct3D12::D3D12_CACHED_PIPELINE_STATE::default(), Flags: Direct3D12::D3D12_PIPELINE_STATE_FLAG_NONE, };');
  ordered(compute, ['self.load_shader(&desc.stage, desc.layout, naga::ShaderStage::Compute, None)?;', 'let pso_desc', 'let pso_create_start:', '.then(Instant::now);', 'let pair = unsafe { self.raw.CreateComputePipelineState(&pso_desc) };', 'if let Some(start) = pso_create_start', 'air_compile_phase phase=pso_create stage={:?} elapsed_ms={:.3}', 'desc.label, start.elapsed()', '\n            pair', 'unsafe { blob_cs.destroy() };', 'pair.map_err(|err|', 'crate::PipelineError::Linkage(wgt::ShaderStages::COMPUTE, err.to_string())', '})?;', 'raw.SetName', 'self.counters.compute_pipelines.add(1);', 'Ok(super::ComputePipeline']);
});

test('actual enabled capture attributes all five stages, retains flags and hides full HLSL logging', () => {
  const file = new URL('../docs/evidence/dx12-hal-compile-phases-20261106/enabled-dx12.log.gz', import.meta.url);
  const text = gunzipSync(readFileSync(file)).toString('utf8');
  assert.doesNotMatch(text, /Naga generated shader|wgpu_hal::dx12::device/);
  const json = text.split(/\r?\n/).filter(line => line.startsWith('{')).map(line => JSON.parse(line));
  assert.equal(json[0].compilePhaseLogging, true);
  assert.equal(json[0].shaderDebug, true);
  assert.equal(json[0].validation, true);
  assert.equal(json[0].instanceFlags, 3);
  const matches = [...text.matchAll(/air_compile_phase phase=(hlsl_prepare|bytecode_compile|pso_create) (?:compiler=(dxc|fxc) )?stage=(None|Some\("([^"]+)"\)) elapsed_ms=(\d+\.\d+)/g)];
  assert.equal(matches.length, 18);
  assert.equal(matches.filter(m => m[3] === 'None').length, 3, 'Unlabeled internal pipeline is separate');
  for (const row of json.filter(row => row.compileWallMs !== undefined)) {
    const phases = matches.filter(m => m[4] === row.stage);
    assert.deepEqual(phases.map(m => m[1]), ['hlsl_prepare', 'bytecode_compile', 'pso_create']);
    assert.equal(phases[1][2], 'dxc');
    const sum = phases.reduce((total, m) => total + Number(m[5]), 0);
    assert.ok(sum <= row.pipelineCreateWallMs + 0.002, 'Rounded inner intervals fit outer pipeline interval');
  }
  const draws = json.filter(row => row.repeat !== undefined);
  assert.equal(draws.length, 2);
  for (const row of draws) {
    assert.equal(row.outputSha256, 'e3aa17e0e1fa408d1c9c83c4029717fd84acf4053c2cc248ca5570c43e21a340');
    assert.equal(row.nonfiniteHalfWords, 0);
    assert.equal(row.mismatchedHalfWords, 323);
    assert.equal(row.exact, false);
  }
});

test('actual disabled capture produces no inner phase records or generated source', () => {
  for (const name of ['disabled-vulkan']) {
    const file = new URL(`../docs/evidence/dx12-hal-compile-phases-20261106/${name}.log.gz`, import.meta.url);
    const text = gunzipSync(readFileSync(file)).toString('utf8');
    assert.doesNotMatch(text, /air_compile_phase|Naga generated shader/);
    const json = text.split(/\r?\n/).filter(line => line.startsWith('{')).map(line => JSON.parse(line));
    assert.equal(json[0].compilePhaseLogging, false);
    assert.equal(json[0].validation, true);
    assert.equal(json.filter(row => row.compileWallMs !== undefined).length, 5);
    assert.equal(json.filter(row => row.repeat !== undefined).length, 2);
    for (const row of json.filter(row => row.repeat !== undefined)) {
      assert.equal(row.outputSha256, '6b935978e9fb104ee54dc044efd81261c10bf4eb8b66d15f67bb7606c9398d39');
      assert.equal(row.nonfiniteHalfWords, 0);
      assert.equal(row.exact, false);
    }
  }
});

test('debug compiler mode evidence keeps DEBUG separate from validation and optimization claims', () => {
  const compiler = readFileSync(new URL('../native/vendor/wgpu-hal/src/dx12/shader_compilation.rs', import.meta.url), 'utf8');
  assert.match(compiler, /contains\(wgt::InstanceFlags::DEBUG\)[^]*?compile_args\.push\(Dxc::DXC_ARG_DEBUG\);\s*compile_args\.push\(Dxc::DXC_ARG_SKIP_OPTIMIZATIONS\);/);
  const replay = readFileSync(new URL('../native/src/bin/specular-replay.rs', import.meta.url), 'utf8');
  assert.match(replay, /instance::configure_descriptor\(wgpu::InstanceDescriptor \{\s*backends: backend,\s*\.\.Default::default\(\)/);
  assert.match(replay, /setup\.descriptor\.flags = replay_shader_flags\(setup\.descriptor\.flags, optimized_shaders\);/);
});
