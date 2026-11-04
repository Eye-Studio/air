import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceReadiness } from '../tools/mobile-preflight.mjs';

test('mobile source inventory does not advertise unimplemented packages or XR', () => {
  const result = sourceReadiness();
  assert.equal(result.sharedNativeLibrary, true);
  assert.equal(result.androidRustEntrypoint, true);
  assert.equal(result.androidProject, false);
  assert.equal(result.iosProject, false);
  assert.equal(result.openXrFeature, false);
  assert.equal(result.nativeMobileAccepted, false);
  assert.match(result.note, /not build/);
});
