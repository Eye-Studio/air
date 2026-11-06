import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';

const source = readFileSync(new URL('../native/src/bin/specular-replay.rs', import.meta.url), 'utf8');
const timing = source.slice(source.indexOf('        let start = Instant::now();'),
  source.indexOf('    let output = &c.metadata["output"][0];'));

test('compile phase timestamps immediately follow the original API boundaries', () => {
  assert.match(timing, /let start = Instant::now\(\);\s*(?:\/\/[^\n]*\n\s*)?let module = device\.create_shader_module\(wgpu::ShaderModuleDescriptor \{[^]*?\}\);\s*let shader_module_end = Instant::now\(\);\s*pipelines\.push\(/);
  assert.match(timing, /pipelines\.push\(\s*device\.create_compute_pipeline\(&wgpu::ComputePipelineDescriptor \{[^]*?\}\),\s*\);\s*let pipeline_create_end = Instant::now\(\);\s*device\.poll\(wgpu::Maintain::Wait\);\s*let pipeline_wait_end = Instant::now\(\);\s*println!\(/);
  assert.equal((timing.match(/create_shader_module\(/g) ?? []).length, 1);
  assert.equal((timing.match(/create_compute_pipeline\(/g) ?? []).length, 1);
});

test('JSON preserves the legacy total and partitions the same interval without gaps', () => {
  for (const [field, start, end] of [
    ['compileWallMs', 'start', 'pipeline_wait_end'],
    ['shaderModuleWallMs', 'start', 'shader_module_end'],
    ['pipelineCreateWallMs', 'shader_module_end', 'pipeline_create_end'],
    ['pipelineWaitWallMs', 'pipeline_create_end', 'pipeline_wait_end'],
  ]) {
    assert.match(timing, new RegExp(`"${field}"\\s*:\\s*phase_wall_ms\\(${start}, ${end}\\)`));
  }
  assert.match(timing, /"stage"\s*:\s*stage\["id"\]/);
  assert.match(source, /fn phase_wall_ms\(start: Instant, end: Instant\) -> f64 \{\s*end\.duration_since\(start\)\.as_secs_f64\(\) \* 1000\.0\s*\}/);
});

test('timing retains the post-loop validation wait and error scope', () => {
  assert.match(timing, /\}\)\s*\);\s*\}\s*device\.poll\(wgpu::Maintain::Wait\);\s*if let Some\(error\) = pollster::block_on\(device\.pop_error_scope\(\)\) \{\s*return Err\(error\.into\(\)\);\s*\}/);
  assert.match(timing, /not isolated Naga\/driver costs: async work may spill between phases/);
});

test('HAL phase logging is explicit, strict and does not enable broad source logging or change flags', () => {
  assert.match(source, /fn compile_phase_logging\(value: Option<&std::ffi::OsStr>\) -> Result<bool>/);
  assert.match(source, /None if value\.is_none\(\) => Ok\(false\)/);
  assert.match(source, /Some\("0"\) => Ok\(false\)/);
  assert.match(source, /Some\("1"\) => Ok\(true\)/);
  assert.match(source, /_ => Err\("AIR_REPLAY_COMPILE_PHASES must be 0 or 1"\.into\(\)\)/);
  const setup = source.slice(source.indexOf('    let compile_phases ='), source.indexOf('    let c = capture_io::load'));
  assert.match(setup, /if compile_phases \{[^]*env_logger::Builder::new\(\)[^]*filter_level\(log::LevelFilter::Off\)[^]*filter_module\("air::compile_phase", log::LevelFilter::Info\)/);
  assert.doesNotMatch(setup, /parse_env|from_env|flags\.(?:set|remove|insert)/);
  assert.match(source, /"shaderDebug":setup\.descriptor\.flags\.contains\(wgpu::InstanceFlags::DEBUG\)/);
  assert.match(source, /"validation":setup\.descriptor\.flags\.contains\(wgpu::InstanceFlags::VALIDATION\)/);
});

test('actual Vulkan and DX12 phase exports partition all five stages and retain native outputs', () => {
  for (const [backend, hash, differences] of [
    ['vulkan', '6b935978e9fb104ee54dc044efd81261c10bf4eb8b66d15f67bb7606c9398d39', 460],
    ['dx12', 'e3aa17e0e1fa408d1c9c83c4029717fd84acf4053c2cc248ca5570c43e21a340', 323],
  ]) {
    const file = new URL(`../docs/evidence/specular-compile-phases-20261106/${backend}.log.gz`, import.meta.url);
    const lines = gunzipSync(readFileSync(file)).toString('utf8').split(/\r?\n/);
    const records = lines.filter(line => line.startsWith('{')).map(line => JSON.parse(line));
    const phases = records.filter(row => row.compileWallMs !== undefined);
    assert.deepEqual(phases.map(row => row.stage), [
      'specularPrepare', 'specularExpand', 'specularLighting', 'specularSolarLighting', 'specularCompose',
    ]);
    for (const row of phases) {
      const values = [row.shaderModuleWallMs, row.pipelineCreateWallMs, row.pipelineWaitWallMs];
      assert.ok(values.every(value => Number.isFinite(value) && value >= 0));
      assert.ok(Math.abs(values.reduce((a, b) => a + b, 0) - row.compileWallMs) < 1e-8);
    }
    const draws = records.filter(row => row.repeat !== undefined);
    assert.deepEqual(draws.map(row => row.repeat), [0, 1]);
    for (const row of draws) {
      assert.equal(row.outputSha256, hash);
      assert.equal(row.nonfiniteHalfWords, 0);
      assert.equal(row.mismatchedHalfWords, differences);
      assert.equal(row.exact, false, 'Known browser mismatch must not be hidden');
    }
  }
});
