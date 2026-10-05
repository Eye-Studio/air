/** Diagnostic artifacts only; no new production binding, tolerance or algorithm. */
export function instrumentGlassContact(contact, motion) {
  if (typeof contact !== 'string' || typeof motion !== 'string') throw new TypeError('WGSL sources required');
  const reasons = [];
  const annotated = contact.replace(/return (?:GlassResolveState\(start, velocity, 0u, work\)|glassResolveFail\([^;]+\)|glassFail\([^;]+\)|glassSweepInvalid\([^;]+\)|GlassSweepResult\([^;]*GLASS_SWEEP_INVALID[^;]*\));/g,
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
      `motionCandidates[i] = vec4f(glassDiagnosticScalars, f32(glassDiagnosticCode)); atomicStore(&motionStatus[3], glassDiagnosticCode); ${marker}`),
    reasons,
  };
}
