import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { instrumentGlassContact } from '../native/tools/glass-contact-diagnostic.mjs';

const contact = fs.readFileSync(new URL('../shaders/compute/liquid-glass-contact.wgsl', import.meta.url), 'utf8');
const motion = fs.readFileSync(new URL('../shaders/compute/liquid-motion.wgsl', import.meta.url), 'utf8');

test('diagnostic artifacts retain original failure returns and record source locations', () => {
  const output = instrumentGlassContact(contact, motion);
  assert(output.reasons.length > 20);
  const resolveFailures = contact.match(/return glassResolveFail\([^;]+\);/g) ?? [];
  assert(resolveFailures.length > 40);
  assert.equal(output.reasons.filter(r => r.statement.startsWith('return glassResolveFail(')).length,
    resolveFailures.length);
  assert.equal(new Set(output.reasons.map(r => r.code)).size, output.reasons.length);
  for (const reason of output.reasons) {
    const firstLine = reason.statement.split('\n')[0];
    assert(contact.split('\n')[reason.line - 1].includes(firstLine));
    assert(output.contact.includes(reason.statement));
  }
  assert(output.motion.includes('f32(glassDiagnosticCode)'));
  assert(output.motion.includes('atomicOr(&motionStatus[0], 1u); atomicAdd(&motionStatus[2], 1u); return;'));
});

test('reason injection preserves predicates and return values exactly', () => {
  const input = 'fn f() {\n if (bad) { return glassFail(start, velocity, work); }\n return GlassResolveState(start, velocity, 0u, work);\n}';
  const output = instrumentGlassContact(input, motion);
  assert.deepEqual(output.reasons.map(({ code, line, statement }) => ({ code, line, statement })), [
    { code: 1, line: 2, statement: 'return glassFail(start, velocity, work);' },
    { code: 2, line: 3, statement: 'return GlassResolveState(start, velocity, 0u, work);' },
  ]);
  const restored = output.contact.replace(/^var<private>[^\n]*\n/gm, '')
    .replace(/if \(glassDiagnosticCode == 0u\) \{ glassDiagnosticCode = \d+u; \} /g, '');
  assert.equal(restored, input);
});

test('changed or ambiguous motion failure sites fail rather than silently misinstrument', () => {
  assert.throws(() => instrumentGlassContact(contact, ''), /marker changed/);
  assert.throws(() => instrumentGlassContact(contact, `${motion}\n${motion}`), /marker changed/);
  assert.throws(() => instrumentGlassContact('', motion), /no contact failure/);
  assert.throws(() => instrumentGlassContact(null, motion), /sources required/);
});
