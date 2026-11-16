const floatBits = new DataView(new ArrayBuffer(4));

function outward(value, upper) {
  let rounded = Math.fround(value);
  if (!Number.isFinite(value) || !Number.isFinite(rounded)) throw RangeError('Height envelope overflow');
  if (upper ? rounded < value : rounded > value) {
    if (rounded === 0) rounded = upper ? 2 ** -149 : -(2 ** -149);
    else {
      floatBits.setFloat32(0, rounded);
      const bits = floatBits.getUint32(0);
      floatBits.setUint32(0, bits + ((rounded > 0) === upper ? 1 : -1));
      rounded = floatBits.getFloat32(0);
    }
  }
  if (!Number.isFinite(rounded)) throw RangeError('Height envelope overflow');
  return rounded;
}

/** Enclose finite ordered double endpoints with finite outward F32 bounds. */
export function outwardFloat32Interval(min, max) {
  if (!Number.isFinite(min) || !Number.isFinite(max) || min > max)
    throw RangeError('Finite ordered height bounds required');
  return Object.freeze({min: outward(min, false), max: outward(max, true)});
}

function sum3(x, y, z) {
  // Retain small residuals across cancellation; do not round terms to F32.
  const s = x + y, v = s - x, error = (x - (s - v)) + (y - v);
  const t = s + z, w = t - s, tail = (s - (t - w)) + (z - w);
  return t + (error + tail);
}

/** Independent interval bounds for P+a(A-P)+b(C-P).
 * Tight weight intervals default to [0,1]. The fourth full-weight corner is
 * A+C-P, NOT a convex combination. All 32 multilinear corners use doubles;
 * only the final extrema are rounded outward to F32.
 */
export function composeHeightEnvelope(parent, actor, camera, {actorWeight = [0, 1], cameraFactor = [0, 1]} = {}) {
  for (const bound of [parent, actor, camera]) {
    if (!bound || !Number.isFinite(bound.min) || !Number.isFinite(bound.max) || bound.min > bound.max)
      throw RangeError('Finite ordered height bounds required');
  }
  for (const range of [actorWeight, cameraFactor]) {
    if (!Array.isArray(range) || range.length !== 2 || !range.every(Number.isFinite)
      || range[0] < 0 || range[1] > 1 || range[0] > range[1])
      throw RangeError('Ordered weight intervals within [0,1] required');
  }
  let min = Infinity, max = -Infinity;
  for (const p of [parent.min, parent.max]) for (const a of [actor.min, actor.max])
    for (const c of [camera.min, camera.max]) for (const alpha of actorWeight) for (const beta of cameraFactor) {
      // Coefficients cancel inactive P exactly at fixed 0/1 weights.
      const h = sum3((1 - alpha - beta) * p, alpha * a, beta * c);
      min = Math.min(min, h); max = Math.max(max, h);
    }
  return outwardFloat32Interval(min, max);
}

/** Immutable texel min/max pyramid. No GPU, geographic or interpolation policy.
 * query uses nonempty half-open safe-integer texel rectangles. X wraps only
 * when periodicX is true; otherwise X and always Y extend their edge texels.
 * Bilinear callers must include all contributing texels (the +1 neighbor);
 * this module does not silently enlarge the requested rectangle.
 */
export function buildHeightEnvelope({data, width, height, periodicX = false} = {}) {
  if (![width, height].every(n => Number.isSafeInteger(n) && n > 0)
    || !Number.isSafeInteger(width * height) || !(data instanceof Float32Array)
    || data.length !== width * height || typeof periodicX !== 'boolean')
    throw RangeError('Float32 grid dimensions and periodicX required');
  const copy = data.slice();
  if (!copy.every(Number.isFinite)) throw RangeError('Finite height texels required');
  const levels = [{width, height, min: copy, max: copy}];
  while (levels.at(-1).width > 1 || levels.at(-1).height > 1) {
    const child = levels.at(-1), w = Math.ceil(child.width / 2), h = Math.ceil(child.height / 2);
    const min = new Float32Array(w * h), max = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let lo = Infinity, hi = -Infinity;
      for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
        const cx = 2 * x + dx, cy = 2 * y + dy;
        if (cx >= child.width || cy >= child.height) continue;
        const i = cy * child.width + cx;
        lo = Math.min(lo, child.min[i]); hi = Math.max(hi, child.max[i]);
      }
      min[y * w + x] = lo; max[y * w + x] = hi;
    }
    levels.push({width: w, height: h, min, max});
  }
  const root = levels.at(-1);
  const global = Object.freeze({min: root.min[0], max: root.max[0]});
  const clamp = (v, size) => Math.max(0, Math.min(size - 1, v));
  function normalizeQuery({x0, y0, x1, y1} = {}) {
    if (![x0, y0, x1, y1].every(Number.isSafeInteger) || x0 >= x1 || y0 >= y1)
      throw RangeError('Nonempty half-open integer texel rectangle required');
    const bottom = clamp(y0, height), top = clamp(y1 - 1, height) + 1;
    let ranges;
    if (!periodicX) ranges = [[clamp(x0, width), clamp(x1 - 1, width) + 1]];
    else if (x1 - x0 >= width) ranges = [[0, width]];
    else {
      const left = ((x0 % width) + width) % width, right = left + (x1 - x0);
      ranges = right <= width ? [[left, right]] : [[left, width], [0, right - width]];
    }
    return {bottom,top,ranges};
  }
  function query(rectangle) {
    const {bottom,top,ranges}=normalizeQuery(rectangle);
    let min = Infinity, max = -Infinity, nodesVisited = 0;
    function visit(levelIndex, x, y, left, right) {
      nodesVisited++;
      const level = levels[levelIndex], span = 2 ** levelIndex;
      const nx = x * span, ny = y * span;
      const ex = Math.min(nx + span, width), ey = Math.min(ny + span, height);
      if (ex <= left || nx >= right || ey <= bottom || ny >= top) return;
      if (left <= nx && ex <= right && bottom <= ny && ey <= top) {
        const i = y * level.width + x;
        min = Math.min(min, level.min[i]); max = Math.max(max, level.max[i]); return;
      }
      const child = levels[levelIndex - 1];
      for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
        const cx = 2 * x + dx, cy = 2 * y + dy;
        if (cx < child.width && cy < child.height) visit(levelIndex - 1, cx, cy, left, right);
      }
    }
    for (const [left, right] of ranges) visit(levels.length - 1, 0, 0, left, right);
    // Extrema are original finite F32 values, so no additional rounding is needed.
    return Object.freeze({min, max, nodesVisited});
  }
  /** Conservative raw-texel cover, NOT exact extrema or a field certificate.
   * A span >= each rectangle extent touches at most 2x2 nodes. Periodic X
   * produces at most two ranges, hence at most eight actual node reads. */
  function queryCover(rectangle){
    const {bottom,top,ranges}=normalizeQuery(rectangle);
    let min=Infinity,max=-Infinity,nodesVisited=0;
    for(const [left,right]of ranges){
      let index=0,span=1;
      while(span<right-left||span<top-bottom){index++;span*=2;}
      const level=levels[index];
      for(let y=Math.floor(bottom/span);y<=Math.floor((top-1)/span);y++)
        for(let x=Math.floor(left/span);x<=Math.floor((right-1)/span);x++){
          const at=y*level.width+x;nodesVisited++;
          min=Math.min(min,level.min[at]);max=Math.max(max,level.max[at]);
        }
    }
    return Object.freeze({min,max,nodesVisited,kind:'cover'});
  }
  return Object.freeze({width, height, periodicX, global, query, queryCover});
}
