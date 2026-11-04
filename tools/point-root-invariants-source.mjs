const pins = Object.freeze({pointFusionLocalTrace:0x585113d0,
  globalReliefTraceSample:0x7b0f62b6,intersectGlobalReliefDistance:0xc33cc4b1});

// Research only: lazy scalar metadata owned by ONE root invocation. No frame
// cache, inter-ray state, field change, binding change or renderer admission.
export function applyPointRootInvariants(source,functionRange) {
  if(typeof source!=='string'||typeof functionRange!=='function'
    ||!source.includes('// singlePointReliefSource:v3-parent1-no-camera\n')
    ||!source.includes('// pointParentElision:exact-weight-one\n')
    ||source.includes('pointRootInvariant')) throw TypeError('Fresh fused single-v3 source required');
  const ranges=Object.entries(pins).map(([name,pin])=> {
    const r=functionRange(source,name);
    if(!r||source.slice(r.start,r.end)!==r.text) throw Error('Invariant function range drift: '+name);
    let h=2166136261;for(const c of r.text)h=Math.imul(h^c.charCodeAt(0),16777619)>>>0;
    if(h!==pin)throw Error('Invariant source policy drift: '+name);
    return {...r,name};
  });
  const once=(s,a,b)=> {if(s.split(a).length!==2)throw Error('Invariant rewrite boundary drift');return s.replace(a,b);};
  for(const r of ranges) {
    let s=r.text;
    if(r.name==='pointFusionLocalTrace') {
      s=once(s,'coordinate: vec2f) -> vec3f {',
        'coordinate: vec2f, pointRootInvariant: ptr<function,vec4f>) -> vec3f {');
      s=once(s,`  let cosine = cos(abs(atan2(frame.projection.x, frame.projection.y)) + frame.grid.y / abs(frame.grid.w));
  let radius = (uGravityBodyRadius() + globalRelief[4] - 4.0) * 0.9999;`,
`  if ((*pointRootInvariant).y == 0.0) {
    (*pointRootInvariant).y = (uGravityBodyRadius() + globalRelief[4] - 4.0) * 0.9999;
    (*pointRootInvariant).z = (uGravityBodyRadius() + globalRelief[5] + 4.0) * 1.0001;
    (*pointRootInvariant).w = cos(abs(atan2(frame.projection.x, frame.projection.y)) + frame.grid.y / abs(frame.grid.w));
  }
  let cosine = (*pointRootInvariant).w;
  let radius = (*pointRootInvariant).y;`);
      s=once(s,'  let outer = (uGravityBodyRadius() + globalRelief[5] + 4.0) * 1.0001;',
        '  let outer = (*pointRootInvariant).z;');
      s=once(s,'  let rdLen = length(rd);','  let rdLen = (*pointRootInvariant).x;');
    } else if(r.name==='globalReliefTraceSample') {
      s=once(s,'tangentSpeed: f32) -> vec4f {',
        'tangentSpeed: f32, pointRootInvariant: ptr<function,vec4f>) -> vec4f {');
      s=once(s,'* length(rd), frame, coordinate);',
        '* length(rd), frame, coordinate, pointRootInvariant);');
      s=s.replaceAll('length(rd)','(*pointRootInvariant).x');
    } else {
      s=once(s,'  if (!(rdLen > 1.0e-12)) { return miss; }',
        '  if (!(rdLen > 1.0e-12)) { return miss; }\n  var pointRootInvariant = vec4f(rdLen,0.0,0.0,0.0);');
      for(const position of ['ro + rd * t','ro + rd * tNext']) {
        s=once(s,`globalReliefTraceSample(${position}, rd, tangentSpeed)`,
          `globalReliefTraceSample(${position}, rd, tangentSpeed, &pointRootInvariant)`);
      }
    }
    r.replacement=s;
  }
  for(const r of ranges.sort((a,b)=>b.start-a.start))source=source.slice(0,r.start)+r.replacement+source.slice(r.end);
  return '// pointRootInvariants:lazy-scalars-v1\n'+source;
}
