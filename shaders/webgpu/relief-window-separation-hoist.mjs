// OFF: compute the position-independent v4 support separation once per ray.
const block = `      let actorFrame = globalReliefPointFrame();
      let moat = uGravityBodyRadius() * globalRelief[d + 38u] * (1.0 / actorFrame.grid.z + 1.0 / abs(actorFrame.grid.w)) + 8.0;
      let separate = length(globalReliefPointVector(d + 4u).xyz - globalReliefPointVector(camera + 4u).xyz)
        > globalRelief[d + 36u] + globalRelief[camera + 36u] + moat;`;
function hash(text) {
  let h=2166136261;
  for(const c of text)h=Math.imul(h^c.charCodeAt(0),16777619)>>>0;
  return h;
}
function once(text,before,after) {
  if(text.split(before).length!==2)throw Error('Window separation source boundary drift');
  return text.replace(before,after);
}
export function hoistReliefWindowSeparation(source,functionRange) {
  if(typeof source!=='string'||typeof functionRange!=='function'
      ||source.includes('airWindowSeparation'))throw TypeError('Fresh canonical relief source required');
  const sample=functionRange(source,'globalReliefTraceSample');
  const root=functionRange(source,'intersectGlobalReliefDistance');
  if(hash(sample.text)!==0xca82fedf||hash(root.text)!==0xb3525c92)
    throw Error('Window separation canonical source drift');
  const helper=`fn airWindowSeparation() -> bool {
  if (globalRelief[0] != 4.0) { return false; }
  let d = u32(globalRelief[15]);
  let camera = u32(globalRelief[d + 37u]);
${block.replace('      let separate =','      return')}
}`;
  let sampled=once(sample.text,
    'fn globalReliefTraceSample(pos: vec3f, rd: vec3f, tangentSpeed: f32)',
    'fn airWindowSeparationSample(pos: vec3f, rd: vec3f, tangentSpeed: f32, windowsSeparate: bool)');
  sampled=once(sampled,block,'      let separate = windowsSeparate;');
  let traced=once(root.text,'  var t = tEnter;',
    '  let windowsSeparate = airWindowSeparation();\n  var t = tEnter;');
  traced=once(traced,'globalReliefTraceSample(ro + rd * t, rd, tangentSpeed)',
    'airWindowSeparationSample(ro + rd * t, rd, tangentSpeed, windowsSeparate)');
  traced=once(traced,'globalReliefTraceSample(ro + rd * tNext, rd, tangentSpeed)',
    'airWindowSeparationSample(ro + rd * tNext, rd, tangentSpeed, windowsSeparate)');
  return once(source,root.text,traced)+'\n'+helper+'\n'+sampled;
}
