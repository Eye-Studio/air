import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const source = read('native/src/bin/specular-replay.rs');
const compact = value => value.replace(/\s+/g, ' ').trim();
const section = (start, end) => {
  const first = source.indexOf(start);
  const last = source.indexOf(end, first + start.length);
  assert.ok(first >= 0 && last > first, `missing section: ${start} ... ${end}`);
  return source.slice(first, last);
};
const parser = section('fn optimized_shader_mode(', 'fn replay_shader_flags(');
const flags = section('fn replay_shader_flags(', 'fn half(');
const main = section('fn main()', '#[cfg(test)]');

test('shader mode parser accepts only absent/build/optimized, rejecting non-Unicode too', () => {
  assert.equal(compact(parser), compact(`
    fn optimized_shader_mode(value: Option<&std::ffi::OsStr>) -> Result<bool> {
      match value.and_then(std::ffi::OsStr::to_str) {
        None if value.is_none() => Ok(false),
        Some("build") => Ok(false),
        Some("optimized") => Ok(true),
        _ => Err("AIR_REPLAY_SHADER_MODE must be build or optimized".into()),
      }
    }
  `));
});

test('invalid shader mode propagates before capture IO, logger initialization or GPU setup', () => {
  const call = 'let optimized_shaders = optimized_shader_mode(std::env::var_os("AIR_REPLAY_SHADER_MODE").as_deref())?;';
  const offset = main.indexOf(call);
  assert.ok(offset >= 0);
  for (const boundary of [
    'env_logger::Builder::new()', 'capture_io::load(', 'instance::configure_descriptor(',
    'wgpu::Instance::new(', 'instance.request_adapter(', 'adapter.request_device(',
  ]) {
    assert.ok(main.indexOf(boundary) > offset, `parser must precede ${boundary}`);
  }
  assert.equal((main.match(/optimized_shader_mode\(/g) ?? []).length, 1);
});

test('build mode preserves every incoming bit; optimized changes only DEBUG and VALIDATION', () => {
  // Exact body protects unknown/future bits as well as the currently named flags.
  assert.equal(compact(flags), compact(`
    fn replay_shader_flags(mut flags: wgpu::InstanceFlags, optimized: bool) -> wgpu::InstanceFlags {
      if optimized {
        flags.remove(wgpu::InstanceFlags::DEBUG);
        flags.insert(wgpu::InstanceFlags::VALIDATION);
      }
      flags
    }
  `));
  assert.match(main, /let mut setup = instance::configure_descriptor\(wgpu::InstanceDescriptor \{\s*backends: backend,\s*\.\.Default::default\(\)\s*\}\)\?;/);
  const assignment = 'setup.descriptor.flags = replay_shader_flags(setup.descriptor.flags, optimized_shaders);';
  assert.ok(main.includes(assignment));
  assert.equal((main.match(/setup\.descriptor\.flags\s*=/g) ?? []).length, 1);
  assert.ok(main.indexOf(assignment) < main.indexOf('wgpu::Instance::new(&setup.descriptor)'));
  const productionInstance = read('native/src/gfx/instance.rs');
  assert.doesNotMatch(productionInstance, /AIR_REPLAY_SHADER_MODE|optimized_shader_mode|replay_shader_flags/);
});

test('compile phase logger mode is independent of shader optimization and flag policy', () => {
  const logging = section('    let compile_phases =', '    let c = capture_io::load');
  assert.match(logging, /compile_phase_logging\(std::env::var_os\("AIR_REPLAY_COMPILE_PHASES"\)\.as_deref\(\)\)\?;/);
  assert.match(logging, /if compile_phases \{[\s\S]*env_logger::Builder::new\(\)[\s\S]*filter_level\(log::LevelFilter::Off\)[\s\S]*filter_module\("air::compile_phase", log::LevelFilter::Info\)/);
  assert.doesNotMatch(logging, /optimized_shaders|replay_shader_flags|InstanceFlags|parse_env|from_env/);
  assert.doesNotMatch(parser + flags, /compile_phases|compile_phase_logging|env_logger/);
});

test('diagnostics report actual final flags and selected mode before instance creation', () => {
  const diagnostics = section('    setup.descriptor.flags =', '    let instance = wgpu::Instance::new');
  for (const pattern of [
    /"instanceFlags"\s*:\s*setup\.descriptor\.flags\.bits\(\)/,
    /"shaderDebug"\s*:\s*setup\.descriptor\.flags\.contains\(wgpu::InstanceFlags::DEBUG\)/,
    /"validation"\s*:\s*setup\.descriptor\.flags\.contains\(wgpu::InstanceFlags::VALIDATION\)/,
    /"shaderMode"\s*:\s*if optimized_shaders \{ "optimized" \} else \{ "build" \}/,
    /"compilePhaseLogging"\s*:\s*compile_phases/,
  ]) assert.match(diagnostics, pattern);
});

test('optimization keeps checked shader creation, default pipeline options and error scopes', () => {
  assert.match(main, /device\.create_shader_module\(wgpu::ShaderModuleDescriptor \{\s*label: Some\(s\(&stage\["id"\]\)\?\),\s*source: wgpu::ShaderSource::Wgsl\(s\(&stage\["code"\]\)\?\.into\(\)\),\s*\}\)/);
  assert.match(main, /compilation_options: Default::default\(\)/);
  assert.match(main, /device\.push_error_scope\(wgpu::ErrorFilter::Validation\)/);
  assert.match(main, /if let Some\(error\) = pollster::block_on\(device\.pop_error_scope\(\)\) \{\s*return Err\(error\.into\(\)\);/);
  assert.doesNotMatch(main, /create_shader_module_unchecked|create_shader_module_trusted|ShaderRuntimeChecks|runtime_checks|bounds_checks|restrict_indexing|unsafe\s*\{/);
});

test('Rust unit contract covers strict spelling and all low-bit flag combinations', () => {
  const unit = section('    fn shader_mode_is_explicit_and_preserves_validation_and_other_flags()', '    #[test]');
  assert.match(unit, /assert!\(!optimized_shader_mode\(None\)\.unwrap\(\)\)/);
  assert.match(unit, /assert!\(!optimized_shader_mode\(Some\(OsStr::new\("build"\)\)\)\.unwrap\(\)\)/);
  assert.match(unit, /assert!\(optimized_shader_mode\(Some\(OsStr::new\("optimized"\)\)\)\.unwrap\(\)\)/);
  assert.match(unit, /for value in \["", "0", "1", "release", "Optimized", " optimized"\] \{\s*assert!\(optimized_shader_mode\(Some\(OsStr::new\(value\)\)\)\.is_err\(\)\)/);
  assert.match(unit, /for bits in 0\.\.32/);
  assert.match(unit, /assert_eq!\(replay_shader_flags\(flags, false\), flags\)/);
  assert.match(unit, /assert_eq!\(optimized\.bits\(\), \(bits & !wgpu::InstanceFlags::DEBUG\.bits\(\)\)\s*\| wgpu::InstanceFlags::VALIDATION\.bits\(\)\)/);
});

test('DXC DEBUG means skip optimization, not a validation toggle or output parity guarantee', () => {
  const compiler = read('native/vendor/wgpu-hal/src/dx12/shader_compilation.rs');
  assert.match(compiler, /contains\(wgt::InstanceFlags::DEBUG\)[\s\S]*?compile_args\.push\(Dxc::DXC_ARG_DEBUG\);\s*compile_args\.push\(Dxc::DXC_ARG_SKIP_OPTIMIZATIONS\);/);
  // Optimized floating-point rounding may differ; retain strict replay rejection.
  assert.match(main, /"exact":mismatch==0&&nonfinite==0/);
  assert.match(main, /"performanceAccepted":false/);
  assert.match(main, /return Err\("Replay output is not bit-exact; no tolerance was silently applied"\.into\(\)\)/);
});

test('actual compiler-mode captures retain validation and expose optimized output drift', () => {
  const hashes = {
    build: 'e3aa17e0e1fa408d1c9c83c4029717fd84acf4053c2cc248ca5570c43e21a340',
    optimized: 'accb9e55e73e84eaa744d9e7aa1cf984086735c1d88472af2471f29e6ce6c65a',
  };
  for (const mode of ['build', 'optimized']) {
    const path = new URL(`../docs/evidence/specular-shader-mode-20261106/${mode}.log.gz`, import.meta.url);
    const text = gunzipSync(readFileSync(path)).toString('utf8');
    const records = text.split(/\r?\n/).filter(line => line.startsWith('{')).map(line => JSON.parse(line));
    assert.equal(records[0].shaderMode, mode);
    assert.equal(records[0].validation, true);
    assert.equal(records[0].shaderDebug, mode === 'build');
    assert.equal(records[0].instanceFlags, mode === 'build' ? 3 : 2);
    assert.equal(records.filter(row => row.compileWallMs !== undefined).length, 5);
    const draws = records.filter(row => row.repeat !== undefined);
    assert.deepEqual(draws.map(row => row.repeat), [0, 1]);
    for (const row of draws) {
      assert.equal(row.outputSha256, hashes[mode]);
      assert.equal(row.nonfiniteHalfWords, 0);
      assert.equal(row.mismatchedHalfWords, mode === 'build' ? 323 : 346);
      assert.equal(row.exact, false);
      assert.equal(row.performanceAccepted, false);
    }
    assert.match(text, /Replay output is not bit-exact; no tolerance was silently applied/);
  }
  assert.notEqual(hashes.build, hashes.optimized, 'Compiler modes cannot share an image baseline silently');
});
