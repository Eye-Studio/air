// Independent compute-camera forward oracle; no SSR acceptance/nearest-hit claim.
export const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
export const sub = (a, b) => a.map((x, i) => x - b[i]);
export function primaryPoint(c, pixel, depth) {
  const uv = [(pixel[0] + .5 - c.eye - c.width / 2 + c.coverage[0]) / c.height,
    -(pixel[1] + .5 - c.height / 2) / c.height + c.coverage[1] * c.sign / c.height];
  const scale = Math.tan(c.fov * Math.PI / 360);
  const d = c.forward.map((x, i) => x + scale * (uv[0] * c.right[i] + uv[1] * c.up[i]));
  const length = Math.hypot(...d);
  return c.origin.map((x, i) => x + depth * d[i] / length);
}

// Execute scalar lanes of the actual emitted WGSL framebuffer expression.
// Unknown syntax fails closed rather than silently substituting oracle math.
export function candidateProjector(wgsl) {
  const expression = wgsl.match(/let frag = ([\s\S]*?);/)[1];
  const lanes = [0, 1].map(lane => {
    let js = expression
      .replace(/vec2f\(projected.x,\s*(-?)projected.y\)/g, (_, minus) => lane ? `${minus}p[1]` : 'p[0]')
      .replace(/vec2f\(uEyeOffsetX\(\) - coverage.x, coverage.y \* u.prevCamRight.w\)/g,
        lane ? '(c.coverage[1]*c.sign)' : '(c.eye-c.coverage[0])')
      .replace(/uResolution\(\).y/g, 'c.height')
      .replace(/uResolution\(\)/g, lane ? 'c.height' : 'c.width');
    if (/vec2f|projected|uEye|coverage\.|u\./.test(js)) throw Error('Unrecognized projection expression');
    return new Function('p', 'c', `return ${js};`);
  });
  return (c, point) => {
    const relative = sub(point, c.origin), z = dot(relative, c.forward);
    if (!(z > .0001)) return null;
    const scale = z * Math.tan(c.fov * Math.PI / 360);
    const p = [dot(relative, c.right) / scale, dot(relative, c.up) / scale];
    return lanes.map(fn => fn(p, c));
  };
}
