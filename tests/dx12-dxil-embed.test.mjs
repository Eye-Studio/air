import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import test from 'node:test';
import {
  ORBIT_GLASS_SOLAR_DXIL_BLOB_FILE,
  ORBIT_GLASS_SOLAR_DXIL_HLSL_FILE,
  ORBIT_GLASS_SOLAR_DXIL_PIN_FILE,
  ORBIT_GLASS_SOLAR_DXIL_PIN_SCHEMA,
} from '../tools/helpers/dx12-orbit-glass-solar-dxil-pin.mjs';
import {
  ORBIT_GLASS_SOLAR_DXIL_EMBED_BUILD_ENV,
  ORBIT_GLASS_SOLAR_DXIL_EMBED_RUNTIME_ENV,
  ORBIT_GLASS_SOLAR_DXIL_EMBED_SCHEMA,
  assertEmbedSinkMatchesContract,
  exportOrbitGlassSolarDxilEmbed,
  loadOrbitGlassSolarDxilEmbedContract,
  validateTwoExportOrbitGlassSolarWitness,
} from '../tools/helpers/dx12-orbit-glass-solar-dxil-embed.mjs';

const source = readFileSync(
  new URL('../native/vendor/wgpu-hal/src/dx12/shader_compilation.rs', import.meta.url),
  'utf8',
).replace(/\r\n/g, '\n');

const embedHelper = readFileSync(
  new URL('../tools/helpers/dx12-orbit-glass-solar-dxil-embed.mjs', import.meta.url),
  'utf8',
);

const section = (start, end) => {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from);
  assert.notEqual(from, -1, `missing section: ${start}`);
  assert.notEqual(to, -1, `missing section end: ${end}`);
  return source.slice(from, to);
};

test('DXIL embed QA is opt-in with exact AIR_DXIL_EMBED_QA=1 spelling', () => {
  assert.match(
    source,
    /fn air_dxil_embed_qa_enabled\(\) -> bool \{\s*std::env::var_os\("AIR_DXIL_EMBED_QA"\)\.as_deref\(\) == Some\(OsStr::new\("1"\)\)\s*\}/,
  );
  assert.match(source, /fn embed_qa_gate_requires_exact_env_spelling\(\)/);
  assert.match(source, /assert!\(!air_dxil_embed_qa_enabled_for\(Some\(OsStr::new\("0"\)\)\)\)/);
  assert.match(source, /assert!\(air_dxil_embed_qa_enabled_for\(Some\(OsStr::new\("1"\)\)\)\)/);
});

test('embed consumption stays on one stock Orbit glassSolarLighting seam', () => {
  const embedBody = section(
    'fn try_orbit_glass_solar_build_embed_hit(',
    'fn dxil_blob_from_bytes(',
  );
  assert.match(embedBody, /stock_orbit_glass_solar_export_seam/);
  assert.match(embedBody, /ORBIT_GLASS_SOLAR_DXIL_EMBED_PROFILE/);
  assert.match(embedBody, /ORBIT_GLASS_SOLAR_DXIL_EMBED_BYTES/);
  assert.doesNotMatch(embedBody, /directPrepare|directMain/);
  assert.doesNotMatch(embedBody, /read\([^)]*\.dxil|load.*\.dxil|join\([^)]*dxil/i);
});

test('embed hit blob reconstruction miss falls through to live DXC compile', () => {
  const compileBody = section('pub(super) fn compile_dxc(', '#[cfg(test)]');
  assert.match(compileBody, /phase=miss reason=dxil_blob_reconstruct/);
  assert.doesNotMatch(compileBody, /DXIL embed:/);
  ordered(compileBody, [
    'match dxil_blob_from_bytes(&dxc_container.utils, &dxil) {',
    'phase=hit entry=',
    'phase=miss reason=dxil_blob_reconstruct',
    'let dxc_direct_invoke_start = air_compile_phase_enabled().then(Instant::now);',
    '.Compile(',
  ]);
});

test('glass-only compile path checks build embed before live DXC with canonical fallback', () => {
  ordered(source, [
    'let dxil_embed_enabled = air_dxil_embed_qa_enabled();',
    'if dxil_embed_enabled {',
    'try_orbit_glass_solar_build_embed_hit(',
    'target: "air::dxil_embed"',
    'let dxc_direct_invoke_start = air_compile_phase_enabled().then(Instant::now);',
    '.Compile(',
    'air_compile_phase phase=dxc_direct_invoke compiler=dxc stage={:?} elapsed_ms={:.3}',
  ]);
  assert.doesNotMatch(source, /try_orbit_direct_prepare_build_embed_hit/);
  assert.doesNotMatch(source, /AIR_DXIL_REUSE_DIAGNOSTIC|dxil_reuse_cache/);
  assert.doesNotMatch(source, /directPrepare|directMain/);
});

test('compile phase diagnostics attribute live DXC separately from embed validator work', () => {
  assert.match(
    source,
    /fn air_compile_phase_enabled\(\) -> bool \{\s*std::env::var_os\("AIR_REPLAY_COMPILE_PHASES"\)\.as_deref\(\) == Some\(OsStr::new\("1"\)\)\s*&& log::log_enabled!\(target: "air::compile_phase", log::Level::Info\)\s*\}/,
  );
  const compileBody = section('pub(super) fn compile_dxc(', '#[cfg(test)]');
  const compileCall = compileBody.indexOf('let dxc_direct_invoke_start');
  const compileInvoke = compileBody.indexOf('.Compile(', compileCall);
  assert.notEqual(compileCall, -1, 'missing dxc_direct_invoke clock');
  assert.notEqual(compileInvoke, -1, 'missing IDxcCompiler3::Compile');
  assert.ok(compileCall < compileInvoke, 'dxc_direct_invoke clock must bracket Compile only');
  assert.doesNotMatch(
    compileBody.slice(compileCall, compileInvoke + '.Compile('.length),
    /validator\.Validate/,
    'dxc_direct_invoke must not bracket validator work',
  );
  const embedBody = section(
    'fn try_orbit_glass_solar_build_embed_hit(',
    'fn dxil_blob_from_bytes(',
  );
  assert.match(embedBody, /phase=embed_dxil_validate stage=\{:\?\} elapsed_ms=\{:.3\}/);
  assert.doesNotMatch(embedBody, /\.Compile\(/);
  ordered(embedBody, [
    'let validate_start = air_compile_phase_enabled().then(Instant::now);',
    'validate_build_embed_orbit_glass_solar_dxil(',
    'phase=embed_dxil_validate',
  ]);
});

test('embed identity guards cover source argv profile and compiler DLL digests', () => {
  const embedBody = section(
    'fn orbit_glass_solar_embed_compiler_identity_match()',
    'fn dxil_blob_from_bytes(',
  );
  assert.match(embedBody, /ORBIT_GLASS_SOLAR_DXIL_EMBED_SOURCE_SHA256/);
  assert.match(embedBody, /ORBIT_GLASS_SOLAR_DXIL_EMBED_DXIL_SHA256/);
  assert.match(embedBody, /ORBIT_GLASS_SOLAR_DXIL_EMBED_DXC_ARGS/);
  assert.match(embedBody, /ORBIT_GLASS_SOLAR_DXIL_EMBED_DXCOMPILER_SHA256/);
  assert.match(embedBody, /ORBIT_GLASS_SOLAR_DXIL_EMBED_DXIL_DLL_SHA256/);
  assert.match(embedBody, /dxcompiler\.dll/);
  assert.match(embedBody, /dxil\.dll/);
  assert.match(embedBody, /phase=miss reason=source_identity/);
  assert.match(embedBody, /phase=miss reason=compiler_identity/);
});

const ORBIT_GLASS_SOLAR_DXIL_WITNESS_PRIMARY_ENV = 'AIR_ORBIT_GLASS_SOLAR_DXIL_WITNESS_PRIMARY';
const ORBIT_GLASS_SOLAR_DXIL_WITNESS_SECONDARY_ENV = 'AIR_ORBIT_GLASS_SOLAR_DXIL_WITNESS_SECONDARY';

function witnessSinkReadyFromEnv(envKey) {
  const raw = process.env[envKey];
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const sink = resolve(raw.trim());
  try {
    if (!isAbsolute(sink) || !statSync(sink).isDirectory()) return null;
    readFileSync(join(sink, ORBIT_GLASS_SOLAR_DXIL_PIN_FILE));
    return sink;
  } catch {
    return null;
  }
}

function optionalTwoExportWitnessDirs() {
  const primary = witnessSinkReadyFromEnv(ORBIT_GLASS_SOLAR_DXIL_WITNESS_PRIMARY_ENV);
  const secondary = witnessSinkReadyFromEnv(ORBIT_GLASS_SOLAR_DXIL_WITNESS_SECONDARY_ENV);
  if (!primary || !secondary) return null;
  return { primary, secondary };
}

test('pinned embed contract uses -Ges (not -Gis) on stock glassSolarLighting argv', () => {
  const { invocation } = loadOrbitGlassSolarDxilEmbedContract();
  assert.ok(invocation.dxcArgs.includes('-Ges'), 'expected DXC -Ges');
  assert.doesNotMatch(invocation.dxcArgs.join(' '), /-Gis\b/);
});

test('verified two-export witness matches pinned contract digests', (t) => {
  const dirs = optionalTwoExportWitnessDirs();
  if (!dirs) {
    t.skip(
      `Set absolute export dirs via ${ORBIT_GLASS_SOLAR_DXIL_WITNESS_PRIMARY_ENV} and ${ORBIT_GLASS_SOLAR_DXIL_WITNESS_SECONDARY_ENV}`,
    );
    return;
  }
  const contract = loadOrbitGlassSolarDxilEmbedContract();
  const witness = validateTwoExportOrbitGlassSolarWitness(dirs.primary, dirs.secondary);
  assert.equal(witness.sourceByteLength, contract.invocation.sourceByteLength);
  assert.equal(witness.dxilByteLength, contract.invocation.dxilByteLength);
  assert.equal(witness.hlslSha256, contract.invocation.sourceSha256);
  assert.equal(witness.dxilSha256, contract.invocation.dxilSha256);
  assert.equal(witness.argsAgree, true);
});

test('default build embed stub keeps integration off without binary assets in tree', () => {
  const out = mkdtempSync(join(tmpdir(), 'air-orbit-glass-solar-dxil-embed-stub-'));
  try {
    const receipt = exportOrbitGlassSolarDxilEmbed(out, null);
    assert.equal(receipt.active, false);
    const rs = readFileSync(join(out, 'orbit_glass_solar_dxil_embed.rs'), 'utf8');
    assert.match(rs, /ORBIT_GLASS_SOLAR_DXIL_EMBED_ACTIVE: bool = false;/);
    assert.match(rs, /ORBIT_GLASS_SOLAR_DXIL_EMBED_BYTES: &\[u8\] = &\[\];/);
    assert.doesNotMatch(rs, /include_bytes!/);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test('active embed export writes include_bytes from bounded verified sink only', (t) => {
  const sourceDir = witnessSinkReadyFromEnv(ORBIT_GLASS_SOLAR_DXIL_WITNESS_PRIMARY_ENV);
  if (!sourceDir) {
    t.skip(
      `Set absolute verified export dir via ${ORBIT_GLASS_SOLAR_DXIL_WITNESS_PRIMARY_ENV}`,
    );
    return;
  }
  const out = mkdtempSync(join(tmpdir(), 'air-orbit-glass-solar-dxil-embed-active-'));
  try {
    assertEmbedSinkMatchesContract(sourceDir);
    const receipt = exportOrbitGlassSolarDxilEmbed(out, sourceDir);
    assert.equal(receipt.active, true);
    const rs = readFileSync(join(out, 'orbit_glass_solar_dxil_embed.rs'), 'utf8');
    assert.match(rs, /ORBIT_GLASS_SOLAR_DXIL_EMBED_ACTIVE: bool = true;/);
    assert.match(rs, /include_bytes!\("orbit-glass-solar-lighting\.dxil"\)/);
    assert.match(rs, /glassSolarLighting/);
    assert.match(rs, /cs_6_7/);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test('negative controls reject drifted sinks and tampered pins', () => {
  const sink = mkdtempSync(join(tmpdir(), 'air-orbit-glass-solar-dxil-embed-negative-'));
  try {
    const pin = {
      schema: ORBIT_GLASS_SOLAR_DXIL_PIN_SCHEMA,
      exportOnly: true,
      runtimeImport: false,
      stockSeam: {
        stageId: 'glassSolarLighting',
        entry: 'glassMain',
        hlslProfile: 'cs_6_7',
        shaderProfileHint: 'world-dry-relief',
      },
      invocation: {
        compilerInstance: 1,
        dxcArgs: ['glassSolarLighting', '-E', 'glassMain', '-T', 'cs_6_6'],
        sourceByteLength: 4,
        dxilByteLength: 8,
      },
      compilerIdentity: { dxcDirectoryEnvKey: 'AIR_DXC_DIRECTORY' },
      artifacts: {
        hlslFile: ORBIT_GLASS_SOLAR_DXIL_HLSL_FILE,
        dxilFile: ORBIT_GLASS_SOLAR_DXIL_BLOB_FILE,
        pinFile: ORBIT_GLASS_SOLAR_DXIL_PIN_FILE,
      },
    };
    const hlsl = Buffer.from('void glassMain() {}');
    const dxil = Buffer.from([0x44, 0x58, 0x42, 0x43, 0, 0, 0, 0]);
    writeFileSync(join(sink, ORBIT_GLASS_SOLAR_DXIL_PIN_FILE), JSON.stringify(pin, null, 2));
    writeFileSync(join(sink, ORBIT_GLASS_SOLAR_DXIL_HLSL_FILE), hlsl);
    writeFileSync(join(sink, ORBIT_GLASS_SOLAR_DXIL_BLOB_FILE), dxil);
    assert.throws(
      () => assertEmbedSinkMatchesContract(sink),
      /identity drift|argv drift|byte length|schema mismatch|Stock seam/i,
    );
  } finally {
    rmSync(sink, { recursive: true, force: true });
  }
});

test('helper exports exact fresh-process env key names', () => {
  assert.match(embedHelper, new RegExp(ORBIT_GLASS_SOLAR_DXIL_EMBED_RUNTIME_ENV));
  assert.match(embedHelper, new RegExp(ORBIT_GLASS_SOLAR_DXIL_EMBED_BUILD_ENV));
  assert.match(embedHelper, new RegExp(ORBIT_GLASS_SOLAR_DXIL_EMBED_SCHEMA));
});

test('DXIL export witness is opt-in with glass-only bounded live-compile sink', () => {
  assert.match(
    source,
    /fn air_dxil_export_qa_enabled\(\) -> bool \{\s*std::env::var_os\("AIR_DXIL_EXPORT_QA"\)\.as_deref\(\) == Some\(OsStr::new\("1"\)\)\s*\}/,
  );
  assert.match(source, /const AIR_DXIL_EXPORT_QA_MAX_WRITES: usize = 1;/);
  assert.match(source, /create_new\(true\)/);
  assert.match(source, /sink_not_absolute/);
  assert.match(source, /export_validated_orbit_glass_solar_dxil_qa/);
  assert.match(source, /ORBIT_GLASS_SOLAR_DXIL_EXPORT_PIN_SCHEMA/);
  assert.doesNotMatch(source, /STOCK_ORBIT_DIRECT_PREPARE|direct_prepare/i);
  const exportBody = section(
    'fn export_validated_orbit_glass_solar_dxil_qa(',
    '// Destructor order should be fine since _dxil and _dxc',
  );
  assert.match(exportBody, /stock_orbit_glass_solar_dxil_export_seam/);
  assert.doesNotMatch(exportBody, /read\([^)]*\.dxil|runtimeImport.*true/i);
  const compileBody = section('pub(super) fn compile_dxc(', '#[cfg(test)]');
  ordered(compileBody, [
    'if air_dxil_export_qa_enabled() {',
    'copy_validated_dxil(&blob)',
    'export_validated_orbit_glass_solar_dxil_qa(',
    'Ok(crate::dx12::CompiledShader::Dxc(blob))',
  ]);
  assert.match(source, /AIR_DXIL_EXPORT_SINK/);
});

test('wgpu-hal build records embed exporter without default env requirement', () => {
  const build = readFileSync(
    new URL('../native/vendor/wgpu-hal/build.rs', import.meta.url),
    'utf8',
  );
  assert.match(build, /AIR_ORBIT_GLASS_SOLAR_DXIL_EMBED_SOURCE/);
  assert.match(build, /export-orbit-glass-solar-dxil-embed\.mjs/);
  assert.match(build, /orbit-glass-solar-dxil-embed-contract\.json/);
  assert.doesNotMatch(build, /AIR_DXIL_EMBED_QA/);
  assert.doesNotMatch(build, /direct-prepare|DIRECT_PREPARE/);
});

test('wgpu-hal default build writes local inactive stub without mandatory Node', () => {
  const build = readFileSync(
    new URL('../native/vendor/wgpu-hal/build.rs', import.meta.url),
    'utf8',
  );
  assert.match(build, /fn write_orbit_glass_solar_dxil_embed_stub/);
  assert.match(build, /ORBIT_GLASS_SOLAR_DXIL_EMBED_ACTIVE: bool = false;/);
  assert.match(build, /should_dispatch_orbit_glass_solar_dxil_embed_exporter/);
  assert.match(build, /CARGO_CFG_TARGET_OS/);
  assert.match(build, /CARGO_FEATURE_DX12/);
  const exporterStart = build.indexOf('fn export_orbit_glass_solar_dxil_embed');
  const mainStart = build.indexOf('fn main()');
  const nodeIdx = build.indexOf('Command::new("node")', exporterStart);
  assert.notEqual(nodeIdx, -1);
  assert.ok(nodeIdx < mainStart, 'Node dispatch must stay inside embed export helper');
  assert.match(build, /should_dispatch_orbit_glass_solar_dxil_embed_exporter\(\)/);
  assert.match(
    build,
    /write_orbit_glass_solar_dxil_embed_stub\(out_dir\)/,
    'default/unsupported path must emit stub locally',
  );
});

test('device load path still delegates compile ownership unchanged', () => {
  const device = readFileSync(
    new URL('../native/vendor/wgpu-hal/src/dx12/device.rs', import.meta.url),
    'utf8',
  ).replace(/\r\n/g, '\n');
  assert.equal((device.match(/shader_compilation::compile_dxc\(/g) ?? []).length, 1);
  assert.doesNotMatch(device, /AIR_DXIL_EMBED_QA|dxil_embed/);
});

function ordered(value, parts) {
  let offset = 0;
  for (const part of parts) {
    const index = value.indexOf(part, offset);
    assert.notEqual(index, -1, `missing or out of order: ${part}`);
    offset = index + part.length;
  }
}