// Inverse ONLY the independently tested dimension fix for historical byte pins.
// Keep the frozen hashes: unrelated shader edits must still fail them.
export function restoreOrbitalDimensionHistory(source,compact=false){
  const normalize=s=>compact?s.replace(/\s+/g,''):s;
  const replacements=[
    ['fn orbitalRingTubeRadius() -> f32 {\n  return 125.0;\n}','fn orbitalRingTubeRadius() -> f32 {\n  return 25.0;\n}'],
    ['const ORBITAL_RIB_DEPTH: f32 = 0.32;\nfn orbitalRibCenterRadius() -> f32 {\n  return orbitalRingTubeRadius() - ORBITAL_RIB_DEPTH * 0.5;\n}\n\n',''],
    ['return distToOrbitalCenterline(rel) < orbitalRingTubeRadius();','return distToOrbitalCenterline(rel) < orbitalRingTubeRadius() * 0.92;'],
    ['let ra = orbitalRibCenterRadius();','let ra = orbitalRingTubeRadius() * 0.9;'],
    ['let inner = orbitalRingTubeRadius() - ORBITAL_RIB_DEPTH;','let inner = orbitalRingTubeRadius() - 0.32;'],
  ];
  for(const [current,old] of replacements)source=source.split(normalize(current)).join(normalize(old));
  // Stage pruning may keep the constant while dropping the unused helper body.
  if(compact)source=source.replace(normalize('const ORBITAL_RIB_DEPTH: f32 = 0.32;'),'');
  return source;
}
