import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
const sha = s => createHash('sha256').update(s).digest('hex');
// Authenticate only the optional IO-port delta; archived GPU outputs stay pinned.
export function restorePrePointProfileFixture(input) {
  let source = input.toString().replaceAll('\r\n', '\n');
  const before = '873d3f2a2a7f638765882f96783f9d297ccbababf37d116f292b6651aef14590';
  if (sha(source) === before) return source;
  assert.equal(sha(source), 'd42883049fe182f077b82f98b44378cfdce0ccf348fbab6b3d16f7b895d7202b', 'Unreviewed point profile fixture revision');
  source = source.replace('width = 128, height = 96, pointFetch', 'width = 128, height = 96')
    .replace('buildCurrentEarthSurfaceFixture({ pointFetch })', 'buildCurrentEarthSurfaceFixture()');
  assert.equal(sha(source), before); return source;
}
