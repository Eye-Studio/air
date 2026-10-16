import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { builder, result } = await loadRayTransport('direct');

test('stored direct composition preserves every operation of the value oracle', () => {
  const restored = result.storedComposeWGSL
    .replace('fn directStageComposeStored(recordIndex: u32)', 'fn directStageCompose(pixel: DirectContinuationPixel)')
    .replaceAll('directStageRecords[recordIndex].parent.', 'parent.')
    .replaceAll('directStageRecords[recordIndex]', 'pixel')
    .replace('    color = parent.leaves[0].color;', '    color = pixel.parent.leaves[0].color;')
    .replace('    color = vec3f(0.0);\n', '    color = vec3f(0.0);\n    let parent = pixel.parent;\n');
  assert.equal(restored, builder.functionRange(result.helpersWGSL, 'directStageCompose').text);
  const entry = builder.functionRange(result.files['direct-compose.wgsl'], 'directMain').text;
  assert.match(entry, /directStageComposeStored\(recordIndex\)/);
  assert.doesNotMatch(entry, /directStageCompose\(directStageRecords/);
  assert.equal(result.manifest.bytesPerPixel, 816);
  assert.doesNotMatch(result.storedComposeWGSL, /\bpixel\b/);
  assert.match(result.storedComposeWGSL, /directWaterDiagnostics\(directStageRecords\[recordIndex\]\)/);
});
