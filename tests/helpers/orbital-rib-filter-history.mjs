import {createHash} from 'node:crypto';

const approved = {
  "orbitalRibPeriodicCoverage": "9d1981af4c6d9385cdbf3c41885de67802a2389607d3d999769be42b87b0585c",
  "orbitalRibArcFootprint": "6f029a5fa659c4bd90bb8eb1e49c4ba636a25e68dda88a10e7c409394f973601",
  "orbitalTubeHoopGlow": "c6f78938923a821c51fc8216992b2e9c32820e70db33b5ace671b80b7c4595a8"
};
const oldGlow = "fn orbitalTubeHoopGlow(hitWorld: vec3f, camPos: vec3f, nor: vec3f) -> vec3f {\n  let p = orbitalLocalPoint(hitWorld);\n  let arc = u.orbitalDetail.x + atan2(p.z, orbitalRingMajorRadius() + p.x) * orbitalRingMajorRadius();\n  let viewDist = length(hitWorld - camPos);\n  let pixelAngle = tan(radians(uFov()) * 0.5) * 2.0 / max(uResolution().y, 1.0);\n  let sigma = max(ORBITAL_HOOP_WIDTH * 0.18, min(viewDist * pixelAngle * 0.75, 14.0));\n  let arcDist = hoopArcDistance(arc);\n  let rib = exp(-(arcDist * arcDist) / max(sigma * sigma, 1e-5));\n  let grazingCos = clamp(1.0 - abs(dot(normalize(camPos - hitWorld), nor)), 0.0, 1.0);\n  let grazing = 0.55 + 0.45 * grazingCos * grazingCos;\n  // Nearby ribs have real geometry. Use this filtered marking only beyond it.\n  let distant = smoothstep(220.0, 300.0, abs(arc - u.orbitalDetail.x));\n  return vec3f(0.42, 0.55, 0.68) * rib * grazing * 0.34 * distant;\n}";

// Invert only the GPU-verified glow-filter delta for independent old byte pins.
export function restoreOrbitalRibFilterHistory(source, compact = false) {
  for (const name of Object.keys(approved)) {
    const start = source.indexOf('fn' + (compact ? '' : ' ') + name + '(');
    if (start < 0) continue;
    const open = source.indexOf('{', start);
    let depth = 1, end = open + 1;
    for (; end < source.length && depth; end++) {
      if (source[end] === '{') depth++;
      if (source[end] === '}') depth--;
    }
    if (depth) throw new Error('Unterminated approved orbital filter: ' + name);
    const body = source.slice(start, end);
    const hash = createHash('sha256').update(body.replace(/\s+/g, '')).digest('hex');
    if (hash !== approved[name]) throw new Error('Approved orbital filter drift: ' + name);
    if (name === 'orbitalTubeHoopGlow') {
      source = source.slice(0, start) + (compact ? oldGlow.replace(/\s+/g, '') : oldGlow) + source.slice(end);
    } else {
      const separator = compact ? '' : '\n\n';
      if (source.slice(end, end + separator.length) !== separator) throw new Error('Orbital filter boundary drift');
      source = source.slice(0, start) + source.slice(end + separator.length);
    }
  }
  return source;
}
