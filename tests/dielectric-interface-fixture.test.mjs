import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDielectricInterfaceFixture } from '../tools/dielectric-interface-fixture.mjs';
import { dielectricInterfaceCases, referenceDielectricInterface }
  from '../tools/dielectric-interface-reference.mjs';
import { dielectricInterfaceWGSL } from '../shaders/webgpu/dielectric-interface.mjs';

const positiveExpression = 'let sinI2 = dot(tangent, tangent);';
const negativeExpression = 'let sinI2 = max(0.0, 1.0 - cosI * cosI);';

test('fixture embeds actual interface source and preserves the record ABI', () => {
  const fixture = buildDielectricInterfaceFixture();
  assert.equal(fixture.format, 'direct-continuation-probe-v2');
  assert.equal(fixture.input_stride, 352);
  assert.equal(fixture.record_stride, 816);
  assert.equal(fixture.negative, false);
  assert.equal(fixture.shader.split(dielectricInterfaceWGSL).length, 2);
  assert.match(fixture.shader, /let h=dielectricInterface\(c\.d\.xyz,c\.n\.xyz,c\.d\.w,c\.n\.w\);/);
  assert.match(fixture.shader, /outputs\[2u\*id\.x\]=cases\[id\.x\]\.expected;/);
  assert.match(fixture.shader, /outputs\[2u\*id\.x\+1u\]=value;/);
  assert.equal(fixture.names.length, dielectricInterfaceCases().length * 4);
  assert.equal(fixture.expected.length, fixture.names.length);
  assert.equal(fixture.inputs.length, fixture.names.length * 88);
  assert.deepEqual(buildDielectricInterfaceFixture(), fixture);
});

test('each packed expectation comes from the independent quantized-input CPU oracle', () => {
  const fixture = buildDielectricInterfaceFixture();
  for (const [caseIndex, c] of dielectricInterfaceCases().entries()) {
    const r = referenceDielectricInterface(c.input);
    const status = c.expectedStatus;
    const transmitted = status === 1 ? r.transmitted : [0, 0, 0];
    const flux = status === 3 ? [0, 0] : [r.fresnel, r.transmittance];
    const scale = c.name === 'tiny-angle-high-ratio' ? 1e9 : 1;
    const expected = [
      [status, flux[0] * 0.1, flux[1] * 0.1, status === 3 ? 0 : 1],
      [...r.reflected, c.input.etaIncident / c.input.etaTransmitted],
      [...transmitted, 1],
      [...transmitted.map(x => x * scale), 1],
    ];
    for (let kind = 0; kind < 4; kind++) {
      const index = caseIndex * 4 + kind;
      const row = fixture.inputs.slice(index * 88, (index + 1) * 88);
      assert.equal(fixture.names[index], `${c.name}/${kind}`);
      assert.deepEqual(row.slice(0, 8), [...c.input.direction, c.input.etaIncident,
        ...c.input.normal, c.input.etaTransmitted]);
      assert.deepEqual(row.slice(8, 12), [kind, scale, 0, 0]);
      assert.deepEqual(fixture.expected[index], expected[kind]);
      assert.deepEqual(row.slice(12, 16), expected[kind].map(Math.fround));
      assert.ok(row.slice(16).every(x => x === 0));
    }
  }
});

test('negative control is exactly one reversible source substitution, never an oracle change', () => {
  const positive = buildDielectricInterfaceFixture();
  const negative = buildDielectricInterfaceFixture({ negative: true });
  assert.equal(positive.shader.split(positiveExpression).length, 2);
  assert.equal(negative.shader.split(negativeExpression).length, 2);
  assert.equal(negative.shader, positive.shader.replace(positiveExpression, negativeExpression));
  assert.equal(positive.shader, negative.shader.replace(negativeExpression, positiveExpression));
  assert.deepEqual({ ...negative, shader: positive.shader, negative: false }, positive);
  const tinyIndex = positive.names.indexOf('tiny-angle-high-ratio/3');
  // A cosine-cancellation implementation returns zero here, far outside 3e-6.
  assert.ok(positive.expected[tinyIndex][0] > 63.9);
});

test('comparison scales keep energy and ordinary directions unscaled', () => {
  const { shader, names, inputs, expected } = buildDielectricInterfaceFixture();
  assert.match(shader, /vec4f\(f32\(h\.status\),h\.fresnel\*\.1,h\.transmittance\*\.1,h\.fresnel\+h\.transmittance\)/);
  assert.match(shader, /c\.params\.x==2\.0\)\{value=vec4f\(h\.transmitted,1\.0\);\}/);
  assert.match(shader, /c\.params\.x==3\.0\)\{value=vec4f\(h\.transmitted\*c\.params\.y,1\.0\);\}/);
  for (const [index, name] of names.entries()) {
    assert.equal(inputs[index * 88 + 9], name.startsWith('tiny-angle-high-ratio/') ? 1e9 : 1);
    if (name.endsWith('/0')) assert.equal(expected[index][3], name.startsWith('critical-exact/') ? 0 : 1);
  }
  assert.equal(3e-6 / 0.1, 3e-5);
});

test('source retains critical, TIR, matched-index and length-admission contracts', () => {
  const source = dielectricInterfaceWGSL;
  assert.match(source, /DIELECTRIC_INVALID: u32 = 0u/);
  assert.match(source, /DIELECTRIC_TRANSMIT: u32 = 1u/);
  assert.match(source, /DIELECTRIC_TIR: u32 = 2u/);
  assert.match(source, /DIELECTRIC_CRITICAL: u32 = 3u/);
  for (const vector of ['direction', 'incidentNormal']) {
    assert.ok(source.includes(`abs(length(${vector}) - 1.0) <= 0.00002`));
    assert.ok(!source.includes(`abs(dot(${vector}, ${vector}) - 1.0)`));
    assert.ok(source.indexOf(`length(${vector})`) < source.indexOf(`normalize(${vector})`));
  }
  assert.match(source, /if \(dot\(rd, n\) > 0\.0\) \{ return result; \}/);
  assert.match(source, /result\.etaRatio = etaIncident \/ etaTransmitted;/);
  assert.match(source, /if \(etaIncident == etaTransmitted\) \{\s*result\.transmitted = rd;\s*result\.transmittance = 1\.0;\s*result\.status = DIELECTRIC_TRANSMIT;\s*return result;/);
  assert.ok(source.indexOf('etaIncident == etaTransmitted') < source.indexOf('abs(discriminant) <= uncertainty'));
  assert.match(source, /if \(abs\(discriminant\) <= uncertainty\) \{\s*result\.status = DIELECTRIC_CRITICAL;\s*return result;/);
  assert.ok(source.indexOf('abs(discriminant) <= uncertainty') < source.indexOf('discriminant < 0.0'));
  assert.match(source, /if \(discriminant < 0\.0\) \{\s*result\.fresnel = 1\.0;\s*result\.status = DIELECTRIC_TIR;\s*return result;/);
  assert.match(source, /let tangent = cross\(cross\(n, rd\), n\);/);
  assert.ok(source.includes(positiveExpression));
  assert.match(source, /result\.transmittance = 1\.0 - result\.fresnel;/);
});


