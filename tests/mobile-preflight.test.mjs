import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import {
  cargoHasLegacyMobileXrFeature,
  cargoHasWindowsOpenXrFeatures,
  collectEnvironment,
  sourceReadiness,
} from '../tools/mobile-preflight.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const preflightCli = join(root, 'tools/mobile-preflight.mjs');

test('repository source inventory reflects checked-in mobile hosts without acceptance', () => {
  const result = sourceReadiness();
  assert.equal(result.sharedNativeLibrary, true);
  assert.equal(result.androidRustEntrypoint, true);
  assert.equal(result.androidProject, true);
  assert.equal(result.iosProject, true);
  assert.equal(result.iosHostSource, true);
  assert.equal(result.openXrFeature, false);
  assert.equal(result.openXrWindowsFeatures, true);
  assert.equal(result.nativeMobileAccepted, false);
  assert.match(result.note, /not build/);
  assert.doesNotMatch(result.note, /accepted/i);
});

test('collectEnvironment stays fail-closed and does not claim install readiness', () => {
  const env = collectEnvironment();
  assert.equal(env.schema, 'air-mobile-preflight-v1');
  assert.equal(env.installReady, false);
  assert.equal(env.source.nativeMobileAccepted, false);
  assert.equal(env.source.openXrFeature, false);
});

test('mobile preflight CLI exits 2 after emitting JSON inventory', () => {
  const run = spawnSync(process.execPath, [preflightCli], {
    encoding: 'utf8',
    windowsHide: true,
  });
  assert.equal(run.status, 2);
  const payload = JSON.parse(run.stdout);
  assert.equal(payload.installReady, false);
  assert.equal(payload.source.iosHostSource, true);
  assert.equal(payload.source.openXrFeature, false);
});

test('legacy mobile xr Cargo alias is distinct from Windows openxr-* features', () => {
  const desktopOnly = '[features]\nopenxr-frame = []\nopenxr-vulkan = []\n';
  assert.equal(cargoHasLegacyMobileXrFeature(desktopOnly), false);
  assert.equal(cargoHasWindowsOpenXrFeatures(desktopOnly), true);
  const legacyMobile = '[features]\nxr = ["dep:openxr"]\n';
  assert.equal(cargoHasLegacyMobileXrFeature(legacyMobile), true);
  assert.equal(cargoHasWindowsOpenXrFeatures(legacyMobile), false);
});

test('fixture without ios host files does not invent iosHostSource', () => {
  const base = mkdtempSync(join(tmpdir(), 'air-mobile-preflight-'));
  try {
    mkdirSync(join(base, 'native/src'), { recursive: true });
    writeFileSync(join(base, 'native/Cargo.toml'), `[lib]
name = "air_native"
[features]
openxr-frame = []
`);
    writeFileSync(join(base, 'native/src/lib.rs'), 'pub fn android_main() {}\n');
    const missing = sourceReadiness(base);
    assert.equal(missing.iosProject, false);
    assert.equal(missing.iosHostSource, false);
    assert.equal(missing.openXrWindowsFeatures, false);
    assert.equal(missing.openXrFeature, false);
    assert.equal(missing.nativeMobileAccepted, false);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});