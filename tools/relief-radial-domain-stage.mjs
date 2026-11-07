import { buildReliefWorldDomainStage } from './relief-world-domain-stage.mjs';
import { reliefRadialDomainWGSL } from './relief-radial-domain-wgsl.mjs';
const once = (source, from, to) => {
  if (source.split(from).length !== 2) throw Error('Radial domain stage: base source anchor drift');
  return source.replace(from, to);
};
export function buildReliefRadialDomainStage(pointFrame) {
  const base = buildReliefWorldDomainStage(pointFrame);
  let code = once(base.code,
    'struct QaWorldOutput { positionLo: vec4f, positionHi: vec4f, coordinate: vec4f, }',
    'struct QaWorldOutput { positionLo: vec4f, positionHi: vec4f, coordinate: vec4f, radial: vec4f, }');
  code = once(code, 'QaWorldOutput(vec4f(0.0),vec4f(0.0),vec4f(0.0))', 'QaWorldOutput(vec4f(0.0),vec4f(0.0),vec4f(0.0),vec4f(0.0))');
  const anchor = '  let q=array<vec2f,3>(';
  code = once(code, anchor, `  let radial=qaRadialDomain(sample,position);
  if (qaDValid) { qaWorldOutputs[id].radial=vec4f(radial,1.0,0.0); }
  // Independent projection fallback: a radial-domain failure must not poison it.
  qaDValid=true;
` + anchor);
  const bindGroups = structuredClone(base.bindGroups);
  bindGroups[0].entries.find(e => e.binding === 1).buffer.minBindingSize = 64;
  bindGroups[0].entries.push({ binding: 3, visibility: 4, buffer: { type: 'uniform', minBindingSize: 32 } });
  return { ...base, id: 'reliefRadialDomainQa', code: code + reliefRadialDomainWGSL, bindGroups,
    manifest: { ...base.manifest, outputStride: 64, radialOffset: 48, radialFrameStride: 32,
      radialInput: 'World camera/height/body/radius uniform, no observed or CPU radial/up bounds',
      rayParameterCorrelationRetained: true, completeFieldAccepted: false } };
}
