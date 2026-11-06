import test from 'node:test';
import assert from 'node:assert/strict';
import { extractDawnHlsl, compareDawnDxil } from '../tools/extract-dawn-hlsl.mjs';

const fixture = `info:
/* Dumped generated HLSL */
[numthreads(8, 8, 1)]
void dawn_entry_point() {}
/* DXC compile flags */
D3DCOMPILE_PACK_MATRIX_ROW_MAJOR
D3DCOMPILE_IEEE_STRICTNESS
D3DCOMPILE_OPTIMIZATION_LEVEL3

/* Dumped disassembled DXIL */
!dx.shaderModel = !{!12}
!12 = !{!"cs", i32 6, i32 8}
`;
test('extracts exact normalized source, flags and referenced compute model without rewriting', () => {
  const { hlsl, report } = extractDawnHlsl(Buffer.from(fixture));
  assert.equal(hlsl, '[numthreads(8, 8, 1)]\nvoid dawn_entry_point() {}\n');
  assert.equal(report.target, 'cs_6_8');
  assert.equal(report.entryPoint, 'dawn_entry_point');
  assert.equal(report.image, false); assert.equal(report.fps, null);
  assert.match(report.dumpSHA256, /^[a-f0-9]{64}$/);
  const crlf = extractDawnHlsl(Buffer.from(fixture.replaceAll('\n', '\r\n')));
  assert.equal(crlf.hlsl, hlsl);
  assert.equal(crlf.report.hlslSHA256, report.hlslSHA256);
  assert.notEqual(crlf.report.dumpSHA256, report.dumpSHA256);
});
test('rejects incomplete, repeated, reordered, non-DXC and unsupported dumps', () => {
  for (const source of ['', fixture + fixture, fixture.replace('/* DXC compile flags */', '/* FXC compile flags */'),
    fixture.replace('D3DCOMPILE_OPTIMIZATION_LEVEL3', 'D3DCOMPILE_SKIP_OPTIMIZATION'),
    fixture.replace('!dx.shaderModel = !{!12}', '!dx.shaderModel = !{!13}'),
    fixture.replace('!"cs"', '!"ps"'), fixture.replace('void dawn_entry_point()', 'void other()'),
    fixture.replace('[numthreads', '#include "external.h"\n[numthreads'),
    fixture.replace('!dx.shaderModel', '!dx.shaderModel = !{!12}\n!dx.shaderModel')]) {
    assert.throws(() => extractDawnHlsl(Buffer.from(source)));
  }
  assert.throws(() => extractDawnHlsl(Buffer.from([255])), /encoded data/);
  assert.throws(() => extractDawnHlsl(Buffer.alloc(16 * 1024 * 1024 + 1)), /Bounded/);
  assert.throws(() => extractDawnHlsl(fixture), /Bounded/);
});

test('compares the whole DXIL text, not only the embedded shader hash', () => {
  const input = Buffer.from(fixture), { dxil } = extractDawnHlsl(input);
  const same = compareDawnDxil(input, Buffer.from(dxil.replaceAll('\n', '\r\n')));
  assert.equal(same.identical, true); assert.equal(same.dawnSHA256, same.cliSHA256);
  const changed = compareDawnDxil(input, Buffer.from(dxil + '; changed\n'));
  assert.equal(changed.identical, false); assert.notEqual(changed.dawnSHA256, changed.cliSHA256);
  assert.throws(() => compareDawnDxil(input, Buffer.alloc(0)), /Bounded/);
});
