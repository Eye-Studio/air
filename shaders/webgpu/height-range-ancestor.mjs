/** Shared WGSL lookup only. Bindings and immutable-generation ownership belong
 * to the caller; metadata cannot authenticate that ranges match terrain data.
 */
export function createHeightRangeAncestorWGSL({ rangesName = 'heightAncestorRanges', levelsName = 'heightAncestorLevels' } = {}) {
  if (![rangesName, levelsName].every(name => typeof name === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(name))
    || rangesName === levelsName) throw TypeError('Distinct WGSL storage identifiers required');
  return `
// tree = levelOffset, levelCount, baseCellWidth, baseCellHeight.
// level = width, height, offsetPairs, cellSpan. Rectangle is half-open CELLS.
fn heightRangeAncestor(tree:vec4u,rectangle:vec4u)->vec4f{
 let unknown=vec4f(1e30,-1e30,0.0,0.0);
 if(tree.z<1u||tree.z>1024u||tree.w<1u||tree.w>1024u){return unknown;}
 let expectedLevels=33u-countLeadingZeros(max(tree.z,tree.w)-1u);
 if(tree.y!=expectedLevels){return unknown;}
 let availableLevels=arrayLength(&${levelsName});
 if(tree.x>availableLevels){return unknown;}
 if(tree.y>availableLevels-tree.x){return unknown;}
 if(rectangle.x>=rectangle.z||rectangle.y>=rectangle.w
   ||rectangle.z>tree.z||rectangle.w>tree.w){return unknown;}
 let shift=32u-countLeadingZeros((rectangle.x^(rectangle.z-1u))|(rectangle.y^(rectangle.w-1u)));
 if(shift>=tree.y){return unknown;}
 let base=${levelsName}[tree.x];
 if(base.x!=tree.z||base.y!=tree.w||base.w!=1u){return unknown;}
 let level=${levelsName}[tree.x+shift];
 let span=1u<<shift;
 if(level.w!=span||level.x!=(tree.z+span-1u)/span||level.y!=(tree.w+span-1u)/span){return unknown;}
 let availablePairs=arrayLength(&${rangesName});
 if(level.z>availablePairs){return unknown;}
 if(level.x*level.y>availablePairs-level.z){return unknown;}
 let at=level.z+(rectangle.y>>shift)*level.x+(rectangle.x>>shift);
 let bounds=${rangesName}[at];
 if(!(bounds.x>=-12000.0&&bounds.y<=10000.0&&bounds.x<=bounds.y)){return unknown;}
 if(bitcast<u32>(bounds.x)==0u&&bitcast<u32>(bounds.y)==0x80000000u){return unknown;}
 return vec4f(bounds,1.0,f32(shift));
}
`;
}
