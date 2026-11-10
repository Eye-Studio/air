import assert from 'node:assert/strict';

/** Decode dedicated integer diagnostics, never colors or timing estimates. */
export function analyzeSolarWork(bytes, width, height) {
  assert.ok(Buffer.isBuffer(bytes) && Number.isInteger(width) && Number.isInteger(height)
    && width > 0 && height > 0 && width * height <= 1024 * 1024 && bytes.length === width * height * 64,
  'Exact bounded SolarWorkRecord extent required');
  const calls = [0, 0, 0, 0], steps = [0, 0, 0, 0], maxima = [0, 0, 0, 0], atLimit = [0, 0, 0, 0];
  let activePixels = 0; const hotPixels = [];
  for (let pixel = 0; pixel < width * height; pixel++) {
    const words = Array.from({ length: 16 }, (_, i) => bytes.readUInt32LE(pixel * 64 + i * 4));
    if (words[12] === 0xffffffff) {
      assert.ok(words.every(word => word === 0xffffffff), 'Inactive record must retain complete poison'); continue;
    }
    assert.deepEqual(words.slice(12), [1, pixel % width, Math.floor(pixel / width), 0], 'Actual global pixel tag required');
    activePixels++;
    for (let i = 0; i < 4; i++) {
      const c = words[i], s = words[4 + i], m = words[8 + i];
      assert.ok(c <= 4096 && m <= 1024 && m <= s && s <= c * m && (c > 0 || (s === 0 && m === 0)),
        'Consistent bounded call/step/max counters required');
      calls[i] += c; steps[i] += s; maxima[i] = Math.max(maxima[i], m); if (m === 1024) atLimit[i]++;
    }
    const totalSteps = words.slice(4, 8).reduce((a, b) => a + b, 0);
    if (totalSteps > 0) {
      hotPixels.push({ x: pixel % width, y: Math.floor(pixel / width), totalSteps,
        calls: words.slice(0, 4), steps: words.slice(4, 8), maxima: words.slice(8, 12) });
      hotPixels.sort((a, b) => b.totalSteps - a.totalSteps || a.y - b.y || a.x - b.x);
      if (hotPixels.length > 12) hotPixels.length = 12;
    }
  }
  assert.ok(activePixels > 0 && calls.reduce((a, b) => a + b, 0) > 0 && steps.reduce((a, b) => a + b, 0) > 0,
    'Nonvacuous executed work required');
  return { width, height, activePixels, scopes: ['other', 'sky-view-body', 'camera-sun', 'volume-sun'],
    calls, steps, maxima, atLimit, hotPixels,
    scope: 'Instrumented integer global-relief root counts only; not GPU cost, budget-exhaustion proof or game FPS' };
}
