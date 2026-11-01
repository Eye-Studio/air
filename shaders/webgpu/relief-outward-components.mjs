/** Experimental global-component MISS guard. No ordinary admission here.
 * Convex blending cannot create a zero while both component fields stay above
 * the growing tolerance band. Numeric margins reuse the renderer's empirical
 * spherical/frame assumptions; this is not a portable IEEE interval proof.
 */
export const RELIEF_OUTWARD_COMPONENTS_WGSL = `
fn reliefOutwardComponentsMiss(ro:vec3f,rd:vec3f,minT:f32)->bool {
  if(globalRelief[0]!=3. || globalReliefParentVersion()!=1.){return false;}
  let R=uGravityBodyRadius();let speed=length(rd);
  if(!(R>=100000. && R<1.e10 && speed>.99999 && speed<1.00001 && minT>=0. && minT<10000.)){return false;}
  let p=ro+rd*minT;let direction=globalReliefDirection(p);
  let outward=dot(direction,rd)/speed-0.0001;
  if(!(outward>0. && outward<1.)){return false;}
  let tangent=sqrt(max(0.,1.-outward*outward));
  let d=u32(globalRelief[15]);let frame=globalReliefPointFrame();
  if(frame.anchor.w!=R || length(frame.anchor.xyz-uBodyCenter()-frame.up.xyz*R)>2.){return false;}
  let parentBound=globalRelief[d+3u];
  if(!(parentBound>=1. && parentBound<10000.)){return false;}
  let parentSlope=sqrt(max(0.,parentBound*parentBound-1.))*1.001;
  let parentRate=outward-parentSlope*tangent;
  if(!(parentRate>0.002)){return false;}
  let altitude=globalReliefRadialAltitude(p);
  if(!(altitude>globalRelief[4]+4.)){return false;}
  let ll=globalReliefLatLon(direction);
  let parentField=altitude-globalReliefSampleHeight(ll.x,ll.y);
  if(!(parentField>1.)){return false;}
  // Once radial altitude exceeds every point node, support exits/reentries
  // cannot create a point blocker. Before then, stay inside ONE pure core.
  if(altitude>frame.projection.w+2.){return true;}
  let last=vec2f(frame.east.w,frame.north.w)-vec2f(1.);
  if(!(all(last>=vec2f(2.)) && all(last<=vec2f(1024.)) && frame.up.w>=1.)){return false;}
  let coordinate=pointHeightCoordinate(frame,p);
  let edge=min(coordinate-vec2f(frame.up.w),last-vec2f(frame.up.w)-coordinate);
  if(!all(edge>vec2f(1.))){return false;}
  let cosine=cos(abs(atan2(frame.projection.x,frame.projection.y))+frame.grid.y/abs(frame.grid.w))-0.00001;
  let inner=(R+globalRelief[4]-4.)*0.9999;
  if(!(inner>0. && cosine>0.01 && frame.grid.z>0. && frame.grid.w<0.
       && all(frame.gradient.xy>=vec2f(0.)))){return false;}
  let pointSlope=length(frame.gradient.xy*abs(frame.grid.zw)/vec2f(cosine,1.))/inner*1.001;
  let pointRate=outward-pointSlope*tangent;
  if(!(pointRate>0.002)){return false;}
  let reach=inner*min(sin(edge.y/abs(frame.grid.w)),cosine*sin(edge.x/frame.grid.z))-4.;
  let clearDistance=max(0.,frame.projection.w+2.-altitude)/outward*1.001;
  if(!(reach>clearDistance)){return false;}
  let point=globalReliefPointSample(p);
  return point.y==1. && altitude-point.x>1.;
}
`;

export function applyReliefOutwardComponents(source, functionRange, { capability = 'full' } = {}) {
  if (typeof source !== 'string' || typeof functionRange !== 'function' || source.includes('reliefOutwardComponentsMiss')) {
    throw TypeError('Unmodified global relief source required');
  }
  if (!['full', 'single-point-v3'].includes(capability)) throw TypeError('Outward component source capability');
  if (capability === 'single-point-v3' && !source.includes('fn globalReliefParentVersion(')) {
    source = 'fn globalReliefParentVersion() -> f32 {\n  return 1.0;\n}\n' + source;
  }
  if (capability === 'single-point-v3' && !source.includes('fn globalReliefPointFrame(')) {
    source = 'fn globalReliefPointFrame() -> PointHeightFrame {\n  return globalReliefPointFrameAt(u32(globalRelief[15]));\n}\n' + source;
  }
  const range = functionRange(source, 'intersectGlobalReliefDistance');
  const dependencies = { globalReliefHeaderOk: 0xf61438b1, globalReliefParentVersion: 0x053830b7,
    globalReliefPointFrame: 0xd3cbac27, globalReliefPointFrameAt: 0x279f48f8,
    globalReliefPointSample: 0xb2fe1cc2, globalReliefPointSampleAt: 0xde81704b,
    pointHeightCoordinate: 0x9f3f7bda, pointHeightSample: 0x20504069,
    globalReliefRadialAltitude: 0x162c8fef, globalReliefDirection: 0xb05833af,
    globalReliefSampleHeight: 0x11ae358e, globalReliefLatLon: 0xd27bec75,
    globalReliefField: 0x59e9b086, globalReliefTraceSample: 0xca82fedf };
  if (capability === 'single-point-v3') Object.assign(dependencies, {
    globalReliefHeaderOk: 0x5246ba15, globalReliefParentVersion: 0x078c893a, globalReliefSampleHeight: 0x4abc1896,
    globalReliefField: 0xd78aa646, globalReliefTraceSample: 0xf515408f,
  });
  for (const [name, expected] of Object.entries(dependencies)) {
    const dependency = functionRange(source, name);
    if (source.slice(dependency.start, dependency.end) !== dependency.text) throw Error('Relief component range drift');
    let actual = 2166136261;
    for (const c of dependency.text) actual = Math.imul(actual ^ c.charCodeAt(0), 16777619) >>> 0;
    if (actual !== expected) throw Error('Relief component dependency drift: ' + name);
  }
  let hash = 2166136261;
  for (const c of range.text) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619) >>> 0;
  const rootPin = capability === 'single-point-v3' ? 0xc33cc4b1 : 0xb3525c92;
  if (hash !== rootPin || source.slice(range.start, range.end) !== range.text) throw Error('Canonical relief root drift');
  const anchor = '  let maxH = globalRelief[5];';
  if (range.text.split(anchor).length !== 2) throw Error('Canonical relief root guard seam');
  const changed = range.text.replace(anchor, '  if (reliefOutwardComponentsMiss(ro, rd, minT)) { return miss; }\n' + anchor);
  return source.slice(0, range.start) + RELIEF_OUTWARD_COMPONENTS_WGSL + changed + source.slice(range.end);
}

export function applySolarOutwardComponentsGraph(graph, functionRange, options) {
  const file = 'specular-solar-lighting.wgsl';
  if (!graph?.manifest || graph.manifest.entryPoint !== 'specularMain' || typeof graph.files?.[file] !== 'string') {
    throw TypeError('Prepared Specular Solar graph required');
  }
  return { ...graph, files: { ...graph.files, [file]: applyReliefOutwardComponents(graph.files[file], functionRange, options) } };
}

export function registerReliefOutwardComponents(target) {
  if (!target || typeof target !== 'object') throw TypeError('Outward registration target');
  const previous = target.EngineReliefOutwardComponents;
  if (previous && previous.applySolarGraph !== applySolarOutwardComponentsGraph) throw Error('Conflicting outward component registration');
  return target.EngineReliefOutwardComponents = Object.freeze({ applySolarGraph: applySolarOutwardComponentsGraph });
}
