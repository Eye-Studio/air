import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

/** Diagnostic artifacts only; no new production binding, tolerance or algorithm. */
export function instrumentGlassContact(contact, motion) {
  if (typeof contact !== 'string' || typeof motion !== 'string') throw new TypeError('WGSL sources required');
  const reasons = [];
  const annotated = contact.replace(/return (?:GlassResolveState\(start, velocity, 0u, work\)|glassFail\([^;]+\)|glassSweepInvalid\([^;]+\)|GlassSweepResult\([^;]*GLASS_SWEEP_INVALID[^;]*\));/g,
    (statement, offset) => {
      const code = reasons.length + 1;
      reasons.push({ code, line: contact.slice(0, offset).split('\n').length, statement });
      return `if (glassDiagnosticCode == 0u) { glassDiagnosticCode = ${code}u; } ${statement}`;
    });
  if (!reasons.length) throw new Error('no contact failure sites found');
  const interpolationGuard = 'if (!(abs(sinTheta) > GLASS_QUAT_EPS)) {';
  const scalarAnnotated = annotated.includes(interpolationGuard)
    ? annotated.replace(interpolationGuard,
      `${interpolationGuard} glassDiagnosticScalars = vec3f(angle, t, sinTheta);`)
    : annotated;
  const marker = 'atomicOr(&motionStatus[0], 1u); atomicAdd(&motionStatus[2], 1u); return;';
  if (motion.split(marker).length !== 2) throw new Error('motion failure diagnostic marker changed');
  return {
    contact: `var<private> glassDiagnosticCode: u32 = 0u;\nvar<private> glassDiagnosticScalars: vec3f;\n${scalarAnnotated}`,
    motion: motion.replace(marker,
      `motionCandidates[i] = vec4f(glassDiagnosticScalars, f32(glassDiagnosticCode)); ${marker}`),
    reasons,
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  if (process.argv.length !== 5) throw new Error('glass-contact-diagnostic <contact.wgsl> <motion.wgsl> <output-prefix>');
  const result = instrumentGlassContact(fs.readFileSync(process.argv[2], 'utf8'), fs.readFileSync(process.argv[3], 'utf8'));
  fs.writeFileSync(`${process.argv[4]}-contact.wgsl`, result.contact);
  fs.writeFileSync(`${process.argv[4]}-motion.wgsl`, result.motion);
  fs.writeFileSync(`${process.argv[4]}-reasons.json`, JSON.stringify(result.reasons, null, 2));
}
