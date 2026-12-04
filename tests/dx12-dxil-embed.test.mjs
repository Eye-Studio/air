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
  ORBIT_GLASS_SOLAR_DXIL_EMBED_VARIANT_ENV,
  ORBIT_GLASS_SOLAR_DXIL_EMBED_VARIANT_NODEBUG,
  ORBIT_GLASS_SOLAR_DXIL_EMBED_RELEASE_LAUNCH_RS_CONST,
  ORBIT_GLASS_SOLAR_DXIL_EMBED_BUILD_VARIANT_RS_CONST,
  assertDxcArgvHasNoForbiddenDebugFlags,
  assertEmbedRsSha256MatchesHex,
  assertEmbedSinkMatchesContract,
  assertNodebugDxcArgvMatchesContract,
  evaluateAirDxilEmbedLaunchPolicy,
  exportOrbitGlassSolarDxilEmbed,
  formatSha256HexAsRustU8ArrayLiteral,
  loadOrbitGlassSolarDxilEmbedContract,
  loadOrbitGlassSolarDxilEmbedNodebugContract,
  parseEmbedRsDxcArgs,
  resolveOrbitGlassSolarDxilEmbedVariant,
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

test('DXIL embed consumption uses build-owned release launch when QA env unset', () => {
  assert.match(source, /fn air_dxil_embed_consumption_enabled\(instance_debug: bool\)/);
  assert.match(source, /ORBIT_GLASS_SOLAR_DXIL_EMBED_RELEASE_LAUNCH_ARMED/);
  assert.match(source, /!cfg!\(debug_assertions\)/);
  assert.match(source, /fn embed_release_launch_policy_arms_nodebug_release_only_when_env_unset\(\)/);
  assert.match(source, /fn embed_qa_gate_requires_exact_env_spelling\(\)/);
});

test('DXIL embed launch policy matrix matches Rust gate helper', () => {
  assert.equal(
    evaluateAirDxilEmbedLaunchPolicy({ runtimeEnv: '1', instanceDebug: true, releaseLaunchArmed: false }),
    true,
  );
  assert.equal(
    evaluateAirDxilEmbedLaunchPolicy({ runtimeEnv: '0', releaseLaunchArmed: true, debugAssertions: false }),
    false,
  );
  assert.equal(
    evaluateAirDxilEmbedLaunchPolicy({ runtimeEnv: 'true', releaseLaunchArmed: true, debugAssertions: false }),
    false,
  );
  assert.equal(
    evaluateAirDxilEmbedLaunchPolicy({
      runtimeEnv: null,
      releaseLaunchArmed: true,
      instanceDebug: false,
      debugAssertions: false,
    }),
    true,
  );
  assert.equal(
    evaluateAirDxilEmbedLaunchPolicy({
      runtimeEnv: null,
      releaseLaunchArmed: true,
      instanceDebug: true,
      debugAssertions: false,
    }),
    false,
  );
  assert.equal(
    evaluateAirDxilEmbedLaunchPolicy({
      runtimeEnv: null,
      releaseLaunchArmed: false,
      debugAssertions: false,
    }),
    false,
  );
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
    'let dxil_embed_enabled = air_dxil_embed_consumption_enabled(debug);',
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
    'fn try_orbit_glass_solar_build_embed_hit(',
    'fn dxil_blob_from_bytes(',
  );
  assert.match(embedBody, /ORBIT_GLASS_SOLAR_DXIL_EMBED_SOURCE_SHA256/);
  assert.match(embedBody, /ORBIT_GLASS_SOLAR_DXIL_EMBED_DXIL_SHA256/);
  assert.match(embedBody, /orbit_glass_solar_embed_invocation_match/);
  assert.match(embedBody, /phase=miss reason=invocation_argv/);
  assert.match(embedBody, /phase=miss reason=source_identity/);
  const argvBody = section(
    'fn orbit_glass_solar_embed_invocation_match(',
    '#[cfg(all(windows, feature = "dx12"))]',
  );
  assert.match(argvBody, /ORBIT_GLASS_SOLAR_DXIL_EMBED_DXC_ARGS/);
  assert.match(embedBody, /phase=miss reason=compiler_identity/);
  assert.match(embedBody, /orbit_glass_solar_embed_compiler_identity_match\(dxc_container\)/);
  const identityBody = section(
    'fn embed_compiler_identity_matches_pin(&self)',
    '#[derive(Debug, Error)]',
  );
  assert.match(identityBody, /ORBIT_GLASS_SOLAR_DXIL_EMBED_DXCOMPILER_SHA256/);
  assert.match(identityBody, /ORBIT_GLASS_SOLAR_DXIL_EMBED_DXIL_DLL_SHA256/);
  assert.match(identityBody, /loader_compiler_dll/);
  assert.match(identityBody, /loader_validator_dll/);
  assert.match(identityBody, /embed_compiler_identity_verified/);
  assert.match(identityBody, /self\._dxc\.is_none\(\)/);
  assert.match(identityBody, /read_bounded_embed_dll/);
  assert.match(identityBody, /AIR_DXIL_EMBED_MAX_COMPILER_DLL_BYTES/);
  const boundedDllBody = section(
    'fn read_bounded_embed_dll(',
    '/// Trusted loader-owned path',
  );
  assert.match(boundedDllBody, /File::open/);
  assert.match(boundedDllBody, /\.take\(max_bytes as u64 \+ 1\)/);
  assert.doesNotMatch(boundedDllBody, /std::fs::read\(path\)/);
  assert.doesNotMatch(identityBody, /AIR_DXC_DIRECTORY/);
  assert.doesNotMatch(identityBody, /std::env::var/);
});

test('embed compiler identity binds to DxcContainer loader paths not AIR_DXC_DIRECTORY', () => {
  const containerBody = section('pub(super) struct DxcContainer', 'impl DxcContainer {');
  assert.match(containerBody, /loader_compiler_dll: Option<PathBuf>/);
  assert.match(containerBody, /loader_validator_dll: Option<PathBuf>/);
  const dynamicCtor = section(
    'pub(super) fn get_dynamic_dxc_container(',
    '/// Creates a [`DxcContainer`] that delegates to the statically-linked version of DXC.',
  );
  ordered(dynamicCtor, [
    'canonical_loader_owned_dll_path(dxc_path.clone())',
    'canonical_loader_owned_dll_path(dxil_path.clone())',
    'DxcLib::new_dynamic(dxc_path)',
    'DxcLib::new_dynamic(dxil_path)',
    'loader_confirmed_dll_path(requested_compiler_dll, &dxc)',
    'loader_confirmed_dll_path(requested_validator_dll, &dxil)',
  ]);
  assert.match(source, /fn loader_mapped_canonical_path\(&self\)/);
  assert.doesNotMatch(
    section('fn orbit_glass_solar_embed_compiler_identity_match(', 'fn orbit_glass_solar_embed_invocation_match('),
    /AIR_DXC_DIRECTORY/,
  );
});

test('dynamic DXC loader path binds mapped module to requested canonical path', () => {
  assert.match(source, /fn loader_mapped_canonical_path_from_symbol\(/);
  assert.match(source, /GetModuleHandleExW/);
  assert.match(source, /GetModuleFileNameW/);
  assert.match(source, /fn loader_confirmed_dll_path\(/);
  assert.match(
    source,
    /let address = unsafe \{ symbol\.into_raw\(\) \}\s*\.as_raw_ptr\(\)/,
  );
  assert.doesNotMatch(source, /symbol\.into_raw\(\) \}\.cast\(\)/);
  assert.match(source, /\(written as usize\) < wide\.len\(\)/);
  assert.match(
    source,
    /if requested == mapped \{\s*Some\(mapped\)\s*\} else \{\s*None\s*\}/,
  );
});

const ORBIT_GLASS_SOLAR_DXIL_WITNESS_PRIMARY_ENV = 'AIR_ORBIT_GLASS_SOLAR_DXIL_WITNESS_PRIMARY';
const ORBIT_GLASS_SOLAR_DXIL_WITNESS_SECONDARY_ENV = 'AIR_ORBIT_GLASS_SOLAR_DXIL_WITNESS_SECONDARY';
const ORBIT_GLASS_SOLAR_DXIL_WITNESS_NODEBUG_PRIMARY_ENV =
  'AIR_ORBIT_GLASS_SOLAR_DXIL_WITNESS_NODEBUG_PRIMARY';
const ORBIT_GLASS_SOLAR_DXIL_WITNESS_NODEBUG_SECONDARY_ENV =
  'AIR_ORBIT_GLASS_SOLAR_DXIL_WITNESS_NODEBUG_SECONDARY';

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

test('debug and nodebug embed contracts share HLSL/compiler identity but differ on argv and DXIL pin', () => {
  const debug = loadOrbitGlassSolarDxilEmbedContract();
  const nodebug = loadOrbitGlassSolarDxilEmbedNodebugContract();
  assert.equal(nodebug.invocation.sourceSha256, debug.invocation.sourceSha256);
  assert.equal(nodebug.invocation.sourceByteLength, debug.invocation.sourceByteLength);
  assert.equal(nodebug.compilerIdentity.dxcompilerDllSha256, debug.compilerIdentity.dxcompilerDllSha256);
  assert.equal(nodebug.compilerIdentity.dxilDllSha256, debug.compilerIdentity.dxilDllSha256);
  assert.notEqual(nodebug.invocation.dxilSha256, debug.invocation.dxilSha256);
  assert.equal(nodebug.invocation.dxilByteLength, 235440);
  assert.equal(nodebug.invocation.dxilSha256, '359e823d23ce89b11965a56ffcfd2234723ed95e7dfa43cc17a9db15656784e6');
  assert.ok(debug.invocation.dxcArgs.includes('-Zi') && debug.invocation.dxcArgs.includes('-Od'));
  assertNodebugDxcArgvMatchesContract(nodebug.invocation.dxcArgs);
});

test('nodebug argv guard uses token includes and rejects injected -Zi/-Od', () => {
  const { invocation } = loadOrbitGlassSolarDxilEmbedNodebugContract();
  assertDxcArgvHasNoForbiddenDebugFlags(invocation.dxcArgs);
  const injectedZi = [...invocation.dxcArgs, '-Zi'];
  assert.ok(injectedZi.includes('-Zi'));
  assert.equal(/\b-Zi\b/.test(injectedZi.join(' ')), false);
  assert.throws(() => assertDxcArgvHasNoForbiddenDebugFlags(injectedZi), /-Zi/);
  assert.throws(
    () => assertDxcArgvHasNoForbiddenDebugFlags([...invocation.dxcArgs, '-Od']),
    /-Od/,
  );
  assert.throws(() => assertNodebugDxcArgvMatchesContract(injectedZi), /-Zi/);
});

test('embed exporter emits full 32-byte SHA256 rust arrays from contract hex digests', () => {
  const contract = loadOrbitGlassSolarDxilEmbedNodebugContract();
  const literal = formatSha256HexAsRustU8ArrayLiteral(contract.invocation.dxilSha256);
  const rs = `pub(crate) const ORBIT_GLASS_SOLAR_DXIL_EMBED_DXIL_SHA256: [u8; 32] = [${literal}];`;
  assertEmbedRsSha256MatchesHex(
    rs,
    'ORBIT_GLASS_SOLAR_DXIL_EMBED_DXIL_SHA256',
    contract.invocation.dxilSha256,
  );
  assert.match(literal, /^0x[0-9a-f]{2}(, 0x[0-9a-f]{2}){31}$/);
});

test('embed variant resolver accepts only debug default or explicit nodebug', () => {
  assert.equal(resolveOrbitGlassSolarDxilEmbedVariant({}), 'debug');
  assert.equal(
    resolveOrbitGlassSolarDxilEmbedVariant({ [ORBIT_GLASS_SOLAR_DXIL_EMBED_VARIANT_ENV]: '  ' }),
    'debug',
  );
  assert.equal(
    resolveOrbitGlassSolarDxilEmbedVariant({
      [ORBIT_GLASS_SOLAR_DXIL_EMBED_VARIANT_ENV]: ORBIT_GLASS_SOLAR_DXIL_EMBED_VARIANT_NODEBUG,
    }),
    ORBIT_GLASS_SOLAR_DXIL_EMBED_VARIANT_NODEBUG,
  );
  assert.throws(
    () => resolveOrbitGlassSolarDxilEmbedVariant({ [ORBIT_GLASS_SOLAR_DXIL_EMBED_VARIANT_ENV]: 'release' }),
    /nodebug/,
  );
});

test('verified two-export nodebug witness matches nodebug contract digests', (t) => {
  const primary = witnessSinkReadyFromEnv(ORBIT_GLASS_SOLAR_DXIL_WITNESS_NODEBUG_PRIMARY_ENV);
  const secondary = witnessSinkReadyFromEnv(ORBIT_GLASS_SOLAR_DXIL_WITNESS_NODEBUG_SECONDARY_ENV);
  if (!primary || !secondary) {
    t.skip(
      `Set absolute export dirs via ${ORBIT_GLASS_SOLAR_DXIL_WITNESS_NODEBUG_PRIMARY_ENV} and ${ORBIT_GLASS_SOLAR_DXIL_WITNESS_NODEBUG_SECONDARY_ENV}`,
    );
    return;
  }
  const contract = loadOrbitGlassSolarDxilEmbedNodebugContract();
  const witness = validateTwoExportOrbitGlassSolarWitness(primary, secondary, contract);
  assert.equal(witness.sourceByteLength, contract.invocation.sourceByteLength);
  assert.equal(witness.dxilByteLength, contract.invocation.dxilByteLength);
  assert.equal(witness.hlslSha256, contract.invocation.sourceSha256);
  assert.equal(witness.dxilSha256, contract.invocation.dxilSha256);
  assert.equal(witness.argsAgree, true);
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
    assert.match(rs, new RegExp(`${ORBIT_GLASS_SOLAR_DXIL_EMBED_RELEASE_LAUNCH_RS_CONST}: bool = false;`));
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
    assert.equal(receipt.variant, 'debug');
    const rs = readFileSync(join(out, 'orbit_glass_solar_dxil_embed.rs'), 'utf8');
    assert.match(rs, /ORBIT_GLASS_SOLAR_DXIL_EMBED_ACTIVE: bool = true;/);
    assert.match(rs, new RegExp(`${ORBIT_GLASS_SOLAR_DXIL_EMBED_RELEASE_LAUNCH_RS_CONST}: bool = false;`));
    assert.match(rs, new RegExp(`${ORBIT_GLASS_SOLAR_DXIL_EMBED_BUILD_VARIANT_RS_CONST}: &str = "debug";`));
    assert.match(rs, /include_bytes!\("orbit-glass-solar-lighting\.dxil"\)/);
    assert.match(rs, /glassSolarLighting/);
    assert.match(rs, /cs_6_7/);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test('active nodebug embed export pins no -Zi/-Od argv and 235440-byte DXIL digest', (t) => {
  const sourceDir = witnessSinkReadyFromEnv(ORBIT_GLASS_SOLAR_DXIL_WITNESS_NODEBUG_PRIMARY_ENV);
  if (!sourceDir) {
    t.skip(
      `Set absolute verified export dir via ${ORBIT_GLASS_SOLAR_DXIL_WITNESS_NODEBUG_PRIMARY_ENV}`,
    );
    return;
  }
  const out = mkdtempSync(join(tmpdir(), 'air-orbit-glass-solar-dxil-embed-nodebug-active-'));
  const priorVariant = process.env[ORBIT_GLASS_SOLAR_DXIL_EMBED_VARIANT_ENV];
  try {
    process.env[ORBIT_GLASS_SOLAR_DXIL_EMBED_VARIANT_ENV] = ORBIT_GLASS_SOLAR_DXIL_EMBED_VARIANT_NODEBUG;
    const contract = loadOrbitGlassSolarDxilEmbedNodebugContract();
    assertEmbedSinkMatchesContract(sourceDir, contract);
    const receipt = exportOrbitGlassSolarDxilEmbed(out, sourceDir);
    assert.equal(receipt.active, true);
    assert.equal(receipt.variant, ORBIT_GLASS_SOLAR_DXIL_EMBED_VARIANT_NODEBUG);
    assert.equal(receipt.dxilByteLength, 235440);
    const rs = readFileSync(join(out, 'orbit_glass_solar_dxil_embed.rs'), 'utf8');
    assert.match(rs, /ORBIT_GLASS_SOLAR_DXIL_EMBED_ACTIVE: bool = true;/);
    assert.match(rs, new RegExp(`${ORBIT_GLASS_SOLAR_DXIL_EMBED_RELEASE_LAUNCH_RS_CONST}: bool = true;`));
    assert.match(rs, new RegExp(`${ORBIT_GLASS_SOLAR_DXIL_EMBED_BUILD_VARIANT_RS_CONST}: &str = "nodebug";`));
    assertNodebugDxcArgvMatchesContract(parseEmbedRsDxcArgs(rs));
    assertEmbedRsSha256MatchesHex(
      rs,
      'ORBIT_GLASS_SOLAR_DXIL_EMBED_DXIL_SHA256',
      contract.invocation.dxilSha256,
    );
    assertEmbedRsSha256MatchesHex(
      rs,
      'ORBIT_GLASS_SOLAR_DXIL_EMBED_SOURCE_SHA256',
      contract.invocation.sourceSha256,
    );
  } finally {
    if (priorVariant === undefined) {
      delete process.env[ORBIT_GLASS_SOLAR_DXIL_EMBED_VARIANT_ENV];
    } else {
      process.env[ORBIT_GLASS_SOLAR_DXIL_EMBED_VARIANT_ENV] = priorVariant;
    }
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
  assert.match(embedHelper, new RegExp(ORBIT_GLASS_SOLAR_DXIL_EMBED_VARIANT_ENV));
  assert.match(embedHelper, new RegExp(ORBIT_GLASS_SOLAR_DXIL_EMBED_SCHEMA));
  assert.match(embedHelper, /evaluateAirDxilEmbedLaunchPolicy/);
  assert.match(embedHelper, new RegExp(ORBIT_GLASS_SOLAR_DXIL_EMBED_RELEASE_LAUNCH_RS_CONST));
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
  assert.match(build, /AIR_ORBIT_GLASS_SOLAR_DXIL_EMBED_VARIANT/);
  assert.match(build, /export-orbit-glass-solar-dxil-embed\.mjs/);
  assert.match(build, /orbit-glass-solar-dxil-embed-contract\.json/);
  assert.match(build, /orbit-glass-solar-dxil-embed-nodebug-contract\.json/);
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
  assert.match(build, /ORBIT_GLASS_SOLAR_DXIL_EMBED_RELEASE_LAUNCH_ARMED: bool = false;/);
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