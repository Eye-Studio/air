import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const ORBIT_GLASS_SOLAR_DXIL_PIN_SCHEMA = 'orbit-glass-solar-dxil-pin-v0';
export const ORBIT_GLASS_SOLAR_DXIL_PIN_FILE = 'orbit-glass-solar-dxil-pin.v0.json';
export const ORBIT_GLASS_SOLAR_DXIL_HLSL_FILE = 'orbit-glass-solar-lighting.hlsl';
export const ORBIT_GLASS_SOLAR_DXIL_BLOB_FILE = 'orbit-glass-solar-lighting.dxil';
export const ORBIT_GLASS_SOLAR_EXPORT_MAX_SOURCE_BYTES = 8 * 1024 * 1024;
export const ORBIT_GLASS_SOLAR_EXPORT_MAX_DXIL_BYTES = 8 * 1024 * 1024;

export const ORBIT_GLASS_SOLAR_EXPORT_SEAM = Object.freeze({
  pinSchema: ORBIT_GLASS_SOLAR_DXIL_PIN_SCHEMA,
  stageId: 'glassSolarLighting',
  entry: 'glassMain',
  hlslProfile: 'cs_6_7',
  hlslFile: ORBIT_GLASS_SOLAR_DXIL_HLSL_FILE,
  dxilFile: ORBIT_GLASS_SOLAR_DXIL_BLOB_FILE,
  pinFile: ORBIT_GLASS_SOLAR_DXIL_PIN_FILE,
});

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function allowedArtifactSet(seam) {
  return new Set([seam.pinFile, seam.hlslFile, seam.dxilFile]);
}

export function assertStockOrbitDxilExportPin(pin, hlsl, dxil, seam = ORBIT_GLASS_SOLAR_EXPORT_SEAM) {
  if (pin.schema !== seam.pinSchema) {
    throw new Error(`Pinned schema mismatch: ${pin.schema}`);
  }
  if (pin.exportOnly !== true || pin.runtimeImport !== false) {
    throw new Error('Export pin must remain export-only with no runtime import');
  }
  const stock = pin.stockSeam ?? {};
  if (
    stock.stageId !== seam.stageId
    || stock.entry !== seam.entry
    || stock.hlslProfile !== seam.hlslProfile
  ) {
    throw new Error(`Stock seam must remain ${seam.stageId}/${seam.entry}/${seam.hlslProfile}`);
  }
  if (!Array.isArray(pin.invocation?.dxcArgs) || pin.invocation.dxcArgs.length === 0) {
    throw new Error('Invocation args must record the full DXC argv material');
  }
  const invocation = pin.invocation;
  if (invocation.sourceByteLength !== hlsl.length) {
    throw new Error('Pinned source byte length mismatch');
  }
  if (invocation.dxilByteLength !== dxil.length) {
    throw new Error('Pinned dxil byte length mismatch');
  }
  if (hlsl.length > ORBIT_GLASS_SOLAR_EXPORT_MAX_SOURCE_BYTES) {
    throw new Error('Pinned HLSL exceeds bounded export cap');
  }
  if (dxil.length > ORBIT_GLASS_SOLAR_EXPORT_MAX_DXIL_BYTES) {
    throw new Error('Pinned DXIL exceeds bounded export cap');
  }
  const artifacts = pin.artifacts ?? {};
  if (
    artifacts.hlslFile !== seam.hlslFile
    || artifacts.dxilFile !== seam.dxilFile
    || artifacts.pinFile !== seam.pinFile
  ) {
    throw new Error('Pinned artifact filenames drifted from stock export names');
  }
  const directory = pin.compilerIdentity?.dxcDirectoryEnvKey;
  if (directory !== 'AIR_DXC_DIRECTORY') {
    throw new Error('Compiler identity must record AIR_DXC_DIRECTORY');
  }
}

export function validateOrbitGlassSolarDxilExportSink(sinkDir) {
  const seam = ORBIT_GLASS_SOLAR_EXPORT_SEAM;
  const allowed = allowedArtifactSet(seam);
  const entries = readdirSync(sinkDir);
  const unknown = entries.filter(name => !allowed.has(name));
  if (unknown.length) {
    throw new Error(`Unexpected export sink files: ${unknown.join(', ')}`);
  }
  if (entries.length !== allowed.size) {
    throw new Error(`Export sink must contain exactly ${allowed.size} artifacts`);
  }

  const pinPath = join(sinkDir, seam.pinFile);
  const hlslPath = join(sinkDir, seam.hlslFile);
  const dxilPath = join(sinkDir, seam.dxilFile);
  const pin = JSON.parse(readFileSync(pinPath, 'utf8'));
  const hlsl = readFileSync(hlslPath);
  const dxil = readFileSync(dxilPath);

  assertStockOrbitDxilExportPin(pin, hlsl, dxil, seam);
  return {
    pin,
    hlslSha256: sha256(hlsl),
    dxilSha256: sha256(dxil),
    sourceByteLength: hlsl.length,
    dxilByteLength: dxil.length,
    invocationArgs: pin.invocation.dxcArgs,
    compilerInstance: pin.invocation.compilerInstance,
  };
}

export function assertExportPin(pin, hlsl, dxil) {
  return assertStockOrbitDxilExportPin(pin, hlsl, dxil, ORBIT_GLASS_SOLAR_EXPORT_SEAM);
}

export function assertSinkIsBoundedDirectory(sinkDir) {
  const stats = statSync(sinkDir);
  if (!stats.isDirectory()) {
    throw new Error('Export sink must be a directory');
  }
}