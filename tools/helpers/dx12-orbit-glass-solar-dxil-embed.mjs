import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import {
  ORBIT_GLASS_SOLAR_DXIL_BLOB_FILE,
  ORBIT_GLASS_SOLAR_DXIL_HLSL_FILE,
  ORBIT_GLASS_SOLAR_DXIL_PIN_FILE,
  ORBIT_GLASS_SOLAR_EXPORT_MAX_DXIL_BYTES,
  ORBIT_GLASS_SOLAR_EXPORT_MAX_SOURCE_BYTES,
  assertExportPin,
  validateOrbitGlassSolarDxilExportSink,
} from './dx12-orbit-glass-solar-dxil-pin.mjs';

export const ORBIT_GLASS_SOLAR_DXIL_EMBED_SCHEMA = 'orbit-glass-solar-dxil-embed-v0';
export const ORBIT_GLASS_SOLAR_DXIL_EMBED_CONTRACT_FILE = 'orbit-glass-solar-dxil-embed-contract.json';
export const ORBIT_GLASS_SOLAR_DXIL_EMBED_BUILD_ENV = 'AIR_ORBIT_GLASS_SOLAR_DXIL_EMBED_SOURCE';
export const ORBIT_GLASS_SOLAR_DXIL_EMBED_RUNTIME_ENV = 'AIR_DXIL_EMBED_QA';
export const ORBIT_GLASS_SOLAR_DXIL_EMBED_OUT_DXIL = ORBIT_GLASS_SOLAR_DXIL_BLOB_FILE;
export const ORBIT_GLASS_SOLAR_DXIL_EMBED_OUT_RS = 'orbit_glass_solar_dxil_embed.rs';

const contractPath = new URL('./orbit-glass-solar-dxil-embed-contract.json', import.meta.url);

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function sha256BytesFromHex(hex) {
  assert.equal(hex.length, 64, 'sha256 hex length');
  const out = Buffer.alloc(32);
  for (let i = 0; i < 32; i += 1) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function loadOrbitGlassSolarDxilEmbedContract() {
  const contract = JSON.parse(readFileSync(contractPath, 'utf8'));
  assert.equal(contract.schema, ORBIT_GLASS_SOLAR_DXIL_EMBED_SCHEMA);
  assert.equal(contract.defaultIntegration, false);
  assert.equal(contract.stockSeam.stageId, 'glassSolarLighting');
  assert.equal(contract.stockSeam.entry, 'glassMain');
  assert.equal(contract.compilerIdentity.dxcDirectoryEnvKey, 'AIR_DXC_DIRECTORY');
  assert.ok(Array.isArray(contract.invocation.dxcArgs) && contract.invocation.dxcArgs.length > 0);
  assert.match(contract.invocation.sourceSha256, /^[a-f0-9]{64}$/);
  assert.match(contract.invocation.dxilSha256, /^[a-f0-9]{64}$/);
  assert.match(contract.compilerIdentity.dxcompilerDllSha256, /^[a-f0-9]{64}$/);
  assert.match(contract.compilerIdentity.dxilDllSha256, /^[a-f0-9]{64}$/);
  return contract;
}

export function assertEmbedSinkMatchesContract(sinkDir, contract = loadOrbitGlassSolarDxilEmbedContract()) {
  assert.ok(typeof sinkDir === 'string' && isAbsolute(sinkDir), 'Embed source must be an absolute directory');
  validateOrbitGlassSolarDxilExportSink(sinkDir);
  const pin = JSON.parse(readFileSync(join(sinkDir, ORBIT_GLASS_SOLAR_DXIL_PIN_FILE), 'utf8'));
  const hlsl = readFileSync(join(sinkDir, ORBIT_GLASS_SOLAR_DXIL_HLSL_FILE));
  const dxil = readFileSync(join(sinkDir, ORBIT_GLASS_SOLAR_DXIL_BLOB_FILE));
  assertExportPin(pin, hlsl, dxil);
  assert.equal(hlsl.length, contract.invocation.sourceByteLength);
  assert.equal(dxil.length, contract.invocation.dxilByteLength);
  assert.equal(sha256(hlsl), contract.invocation.sourceSha256, 'HLSL content identity drift');
  assert.equal(sha256(dxil), contract.invocation.dxilSha256, 'DXIL content identity drift');
  assert.deepEqual(pin.invocation.dxcArgs, contract.invocation.dxcArgs, 'DXC argv drift');
  assert.equal(pin.stockSeam.stageId, contract.stockSeam.stageId);
  assert.equal(pin.stockSeam.entry, contract.stockSeam.entry);
  assert.equal(pin.stockSeam.hlslProfile, contract.stockSeam.hlslProfile);
  assert.equal(dxil[0], 0x44);
  assert.equal(dxil[1], 0x58);
  assert.equal(dxil[2], 0x42);
  assert.equal(dxil[3], 0x43);
  return { pin, hlsl, dxil };
}

export function validateTwoExportOrbitGlassSolarWitness(primarySink, secondarySink, contract = loadOrbitGlassSolarDxilEmbedContract()) {
  const left = assertEmbedSinkMatchesContract(primarySink, contract);
  const right = assertEmbedSinkMatchesContract(secondarySink, contract);
  const hlslAgree = sha256(left.hlsl) === sha256(right.hlsl);
  const dxilAgree = sha256(left.dxil) === sha256(right.dxil);
  const argsAgree = JSON.stringify(left.pin.invocation.dxcArgs)
    === JSON.stringify(right.pin.invocation.dxcArgs);
  assert.equal(hlslAgree, contract.twoExportWitness.hlslSha256Agree, 'witness hlsl agreement drift');
  assert.equal(dxilAgree, contract.twoExportWitness.dxilSha256Agree, 'witness dxil agreement drift');
  assert.equal(argsAgree, contract.twoExportWitness.invocationArgsAgree, 'witness argv agreement drift');
  return {
    hlslSha256: sha256(left.hlsl),
    dxilSha256: sha256(left.dxil),
    sourceByteLength: left.hlsl.length,
    dxilByteLength: left.dxil.length,
    argsAgree,
  };
}

function rustByteArray(bytes) {
  return bytes.map(b => `0x${b.toString(16).padStart(2, '0')}`).join(', ');
}

function rustEscaped(value) {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

export function writeOrbitGlassSolarDxilEmbedStub(outDir) {
  mkdirSync(outDir, { recursive: true });
  const rs = `// Generated by export-orbit-glass-solar-dxil-embed.mjs. QA embed inactive.
pub(crate) const ORBIT_GLASS_SOLAR_DXIL_EMBED_ACTIVE: bool = false;
pub(crate) const ORBIT_GLASS_SOLAR_DXIL_EMBED_STAGE_ID: &str = "glassSolarLighting";
pub(crate) const ORBIT_GLASS_SOLAR_DXIL_EMBED_ENTRY: &str = "glassMain";
pub(crate) const ORBIT_GLASS_SOLAR_DXIL_EMBED_PROFILE: &str = "cs_6_7";
pub(crate) const ORBIT_GLASS_SOLAR_DXIL_EMBED_SOURCE_SHA256: [u8; 32] = [0u8; 32];
pub(crate) const ORBIT_GLASS_SOLAR_DXIL_EMBED_DXIL_SHA256: [u8; 32] = [0u8; 32];
pub(crate) const ORBIT_GLASS_SOLAR_DXIL_EMBED_DXCOMPILER_SHA256: [u8; 32] = [0u8; 32];
pub(crate) const ORBIT_GLASS_SOLAR_DXIL_EMBED_DXIL_DLL_SHA256: [u8; 32] = [0u8; 32];
pub(crate) const ORBIT_GLASS_SOLAR_DXIL_EMBED_DXC_ARGS: &[&str] = &[];
pub(crate) static ORBIT_GLASS_SOLAR_DXIL_EMBED_BYTES: &[u8] = &[];
`;
  writeFileSync(join(outDir, ORBIT_GLASS_SOLAR_DXIL_EMBED_OUT_RS), rs);
}

export function exportOrbitGlassSolarDxilEmbed(outDir, embedSourceDir) {
  if (typeof outDir !== 'string' || !outDir.trim()) {
    throw new Error('OUT_DIR required');
  }
  const output = resolve(outDir);
  mkdirSync(output, { recursive: true });
  if (!embedSourceDir) {
    writeOrbitGlassSolarDxilEmbedStub(output);
    return { active: false };
  }
  assert.ok(isAbsolute(embedSourceDir), 'Embed source directory must be absolute');
  const contract = loadOrbitGlassSolarDxilEmbedContract();
  const receipt = assertEmbedSinkMatchesContract(embedSourceDir, contract);
  if (receipt.dxil.length > ORBIT_GLASS_SOLAR_EXPORT_MAX_DXIL_BYTES
    || receipt.hlsl.length > ORBIT_GLASS_SOLAR_EXPORT_MAX_SOURCE_BYTES) {
    throw new Error('Verified embed payload exceeds bounded caps');
  }
  const dxilOut = join(output, ORBIT_GLASS_SOLAR_DXIL_EMBED_OUT_DXIL);
  copyFileSync(join(embedSourceDir, ORBIT_GLASS_SOLAR_DXIL_BLOB_FILE), dxilOut);
  const argsLines = contract.invocation.dxcArgs
    .map(arg => `    "${rustEscaped(arg)}",`)
    .join('\n');
  const rs = `// Generated by export-orbit-glass-solar-dxil-embed.mjs from verified export witness.
pub(crate) const ORBIT_GLASS_SOLAR_DXIL_EMBED_ACTIVE: bool = true;
pub(crate) const ORBIT_GLASS_SOLAR_DXIL_EMBED_STAGE_ID: &str = "${contract.stockSeam.stageId}";
pub(crate) const ORBIT_GLASS_SOLAR_DXIL_EMBED_ENTRY: &str = "${contract.stockSeam.entry}";
pub(crate) const ORBIT_GLASS_SOLAR_DXIL_EMBED_PROFILE: &str = "${contract.stockSeam.hlslProfile}";
pub(crate) const ORBIT_GLASS_SOLAR_DXIL_EMBED_SOURCE_SHA256: [u8; 32] = [${rustByteArray(sha256BytesFromHex(contract.invocation.sourceSha256))}];
pub(crate) const ORBIT_GLASS_SOLAR_DXIL_EMBED_DXIL_SHA256: [u8; 32] = [${rustByteArray(sha256BytesFromHex(contract.invocation.dxilSha256))}];
pub(crate) const ORBIT_GLASS_SOLAR_DXIL_EMBED_DXCOMPILER_SHA256: [u8; 32] = [${rustByteArray(sha256BytesFromHex(contract.compilerIdentity.dxcompilerDllSha256))}];
pub(crate) const ORBIT_GLASS_SOLAR_DXIL_EMBED_DXIL_DLL_SHA256: [u8; 32] = [${rustByteArray(sha256BytesFromHex(contract.compilerIdentity.dxilDllSha256))}];
pub(crate) const ORBIT_GLASS_SOLAR_DXIL_EMBED_DXC_ARGS: &[&str] = &[
${argsLines}
];
pub(crate) static ORBIT_GLASS_SOLAR_DXIL_EMBED_BYTES: &[u8] = include_bytes!("${ORBIT_GLASS_SOLAR_DXIL_EMBED_OUT_DXIL}");
`;
  writeFileSync(join(output, ORBIT_GLASS_SOLAR_DXIL_EMBED_OUT_RS), rs);
  const files = readdirSync(output).filter(name => name.endsWith('.dxil') || name.endsWith('.rs'));
  return {
    active: true,
    output,
    files,
    sourceByteLength: receipt.hlsl.length,
    dxilByteLength: receipt.dxil.length,
  };
}