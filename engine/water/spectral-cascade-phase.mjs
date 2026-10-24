// All authored cascade periods (512/128/16m) divide this common chart period.
// Reduce in CPU f64 BEFORE rounding; never upload a planetary/world position
// as an f32 phase coordinate. This does not relocate the spherical cap/basis.
export function createSpectralCascadePhaseOrigin(origin=[0,0]){
  if(!Array.isArray(origin)||origin.length!==2||!origin.every(v=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=2**40))
    throw RangeError('cascade phase origin');
  const offset=origin.map(value=>{
    const remainder=value%512;
    const rounded=Math.fround(remainder<0?remainder+512:remainder);
    return rounded===0||rounded===512?0:rounded;
  });
  return Object.freeze({origin:Object.freeze(origin.slice()),offset:Object.freeze(offset)});
}
