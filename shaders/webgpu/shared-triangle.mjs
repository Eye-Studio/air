/** Extract the one canonical predicate without copying its algorithm or changing
 * the character factory. Both browser and native assemblers supply its source. */
export function getTriangleIntersectionWGSL(source){
 const marker='fn intersectTriangle(';
 if(typeof source!=='string'||source.split(marker).length!==2)throw Error('Canonical triangle predicate boundary changed');
 const begin=source.indexOf(marker),end=source.indexOf('\n}\n',begin);
 if(end<begin)throw Error('Canonical triangle predicate termination changed');
 return source.slice(begin,end+2);
}
