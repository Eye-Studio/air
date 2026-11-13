import { buildParentLocalTrace } from './parent-local-trace.mjs';

const DECLARATIONS = `@group(2) @binding(0) var qaRootParentCoarseCache:texture_2d<f32>;
@group(2) @binding(1) var qaRootParentFineCache:texture_2d<f32>;
`;
const GRID = `fn parentLocalGrid(first:vec2i, width:i32, offset:i32) -> ParentLocalBounds {
  let invalid=ParentLocalBounds(vec2f(0.0),vec2f(0.0),vec2f(0.0),false);
  var a=vec4f(0.0); var b=vec4f(0.0);
  if(offset==16 && f32(width)==globalRelief[2]) {
    let w=globalRelief[2]; let h=globalRelief[3];
    if(!(w>=4.0 && w<=4320.0 && w==floor(w) && h>=4.0 && h<=2160.0 && h==floor(h))) { return invalid; }
    let records=vec2i(i32(w)-3,i32(h)-3);
    if(any(first<vec2i(0)) || any(first>=records)) { return invalid; }
    let expected=vec2u(u32(records.x)*2u,u32(records.y));
    if(any(textureDimensions(qaRootParentCoarseCache,0)!=expected)) { return invalid; }
    let pixel=vec2i(first.x*2,first.y);
    a=textureLoad(qaRootParentCoarseCache,pixel,0);
    b=textureLoad(qaRootParentCoarseCache,pixel+vec2i(1,0),0);
  } else if(width==602 && offset>16 && globalRelief[9]>16.0 && f32(offset)==globalRelief[9]) {
    if(globalRelief[10]!=602.0 || any(first<vec2i(0)) || any(first>=vec2i(599))) { return invalid; }
    if(any(textureDimensions(qaRootParentFineCache,0)!=vec2u(1198u,599u))) { return invalid; }
    let pixel=vec2i(first.x*2,first.y);
    a=textureLoad(qaRootParentFineCache,pixel,0);
    b=textureLoad(qaRootParentFineCache,pixel+vec2i(1,0),0);
  } else { return invalid; }
  // Exact f32x8 order: dx,dy then heights,valid,spare. No clamping/rounding
  // or interpolation of signed gradient values. Invalid records fall back.
  if(!(all(abs(a)<=vec4f(24000.0)) && all(abs(b.xy)<=vec2f(12000.0))
    && a.x<=a.y && a.z<=a.w && b.x<=b.y && b.z==1.0 && bitcast<u32>(b.w)==0u)) { return invalid; }
  return ParentLocalBounds(a.xy,a.zw,b.xy,true);
}`;

/** OFF QA source only: two loads on the selected texture, no scalar fallback
 * hidden inside this helper. Invalid cache data returns valid=false so the
 * unchanged parent-local caller retains its canonical trace fallback. Dimensions
 * do NOT authenticate packet identity, format or generation; host owns those.
 * CPU/GPU record-bit equivalence remains a separate qualification gate.
 */
export function buildCachedParentLocalTrace(canonical, range, options = {}) {
  // All canonical pins and actor composition are authenticated by this builder
  // before inspecting or replacing the generated grid helper.
  const source = buildParentLocalTrace(canonical, range, options);
  if (/\bqaRootParent(?:Coarse|Fine)Cache\b/.test(canonical)
    || /@group\s*\(\s*2\s*\)/.test(canonical)) throw Error('Parent cache namespace/group2 collision');
  const r = range(source, 'parentLocalGrid');
  const matches = [...source.matchAll(/\bfn\s+parentLocalGrid\s*\(/g)];
  if (matches.length !== 1 || !r || !Number.isSafeInteger(r.start) || !Number.isSafeInteger(r.end)
    || r.start !== matches[0].index || r.end <= r.start || r.end > source.length
    || source.slice(r.start, r.end) !== r.text) throw Error('Parent cache grid range drift');
  let hash = 2166136261;
  for (let i = 0; i < r.text.length; i++) hash = Math.imul(hash ^ r.text.charCodeAt(i), 16777619) >>> 0;
  if (hash !== 0x8c9c1f16) throw Error('Parent cache grid policy drift');
  return source.slice(0, r.start) + DECLARATIONS + GRID + source.slice(r.end);
}
