import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceReadiness } from '../tools/mobile-preflight.mjs';

test('mobile source inventory reports Android host without claiming mobile or XR acceptance', () => {
  const result = sourceReadiness();
  assert.equal(result.sharedNativeLibrary, true);
  assert.equal(result.androidRustEntrypoint, true);
  assert.equal(result.androidProject, true);
  assert.equal(result.iosProject, false);
  assert.equal(result.openXrFeature, false);
  assert.equal(result.nativeMobileAccepted, false);
  assert.match(result.note, /not build/);
});
