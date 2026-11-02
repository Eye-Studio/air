const add = (a, b) => a.map((v, i) => v + b[i]);
const mul = (a, s) => a.map(v => v * s);
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const unit = a => mul(a, 1 / Math.sqrt(dot(a, a)));
const cross = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
const coverage = [[0,0],[-.25,-.25],[.25,-.25],[-.25,.25],[.25,.25]];

function half(value) {
  const f = new Float32Array([value]), bits = new Uint32Array(f.buffer)[0];
  const sign = (bits >>> 16) & 0x8000, exponent = ((bits >>> 23) & 255) - 127 + 15;
  const mantissa = bits & 0x7fffff;
  if (exponent >= 31) return sign | 0x7c00 | (mantissa ? 0x200 : 0);
  if (exponent <= 0) return sign;
  return sign | (exponent << 10) | ((mantissa + 0x1000) >>> 13);
}

export function screenHitCases() {
  const positive = ['plane', 'coverage-1', 'coverage-2', 'coverage-3', 'coverage-4',
    'right-eye', 'native-compute-y', 'rotated', 'rebased'];
  const negative = ['sky-after-hit', 'water', 'character', 'ring', 'rigid', 'sphere',
    'nonfinite-depth', 'nonfinite-normal', 'depth-edge', 'color-edge', 'normal-edge',
    'behind-surface', 'offscreen', 'zero-direction', 'nonfinite-origin', 'ray-limit', 'depth-limit',
    'invalid-basis', 'nonfinite-fov', 'fractional-eye', 'tiny-view', 'outside-view'];
  return [...positive, ...negative].map(name => ({ name, expectedHit: positive.includes(name) }));
}

export function makeScreenHitCase(spec, abi) {
  const width = 128, height = 48, viewWidth = 64;
  const offset = spec.name === 'right-eye' ? 64 : 0;
  const camera = spec.name === 'rebased' ? [65536, -4096, 8192] : [0,0,0];
  const yaw = spec.name === 'rotated' ? .73 : 0, pitch = spec.name === 'rotated' ? .21 : 0;
  const forward = unit([Math.sin(yaw)*Math.cos(pitch), Math.sin(pitch), Math.cos(yaw)*Math.cos(pitch)]);
  const right = [Math.cos(yaw), 0, -Math.sin(yaw)], up = cross(forward, right);
  const phase = spec.name.startsWith('coverage-') ? Number(spec.name.at(-1)) : spec.name === 'native-compute-y' ? 4 : 0;
  const ySign = spec.name === 'native-compute-y' ? 1 : -1;
  const scale = Math.tan(Math.PI / 6), plane = spec.name === 'ray-limit' ? 512 : spec.name === 'depth-limit' ? 3000 : 10;
  function ray(x, y) {
    const [cx,cy] = coverage[phase];
    const u = (x + .5 - offset - viewWidth/2 + cx) / height;
    const v = -(y + .5 - height/2) / height + cy*ySign/height;
    return unit(add(forward, add(mul(right, u*scale), mul(up, v*scale))));
  }
  const uniform = new Float32Array(abi.sizeBytes / 4);
  const field = (name, values) => {
    const member = abi.members.find(m => m.name === name);
    if (!member) throw Error('Missing fixture ABI field ' + name);
    uniform.set(values, member.offsetBytes / 4);
  };
  field('resolutionEyeTime', [viewWidth, height, offset, 0]);
  field('camPosFov', [...camera, 60]);
  field('cameraForward', [...forward, 0]); field('cameraRight', [...right, 0]); field('cameraUp', [...up, 0]);
  field('orbitalDetail', [0,0,0,phase]); field('prevCamRight', [...right, ySign]);
  if (spec.name === 'invalid-basis') field('cameraRight', [...forward,0]);
  if (spec.name === 'nonfinite-fov') field('camPosFov', [...camera,NaN]);
  if (spec.name === 'fractional-eye') field('resolutionEyeTime', [viewWidth,height,.5,0]);
  if (spec.name === 'tiny-view') field('resolutionEyeTime', [2,height,offset,0]);
  if (spec.name === 'outside-view') field('resolutionEyeTime', [viewWidth,height,width,0]);
  const h0 = new Float32Array(width*height*4), h1 = new Uint16Array(width*height*4);
  const h2 = new Uint16Array(width*height*4), h3 = new Uint16Array(width*height*4);
  const color = [.25,.375,.5], normal = mul(forward, -1);
  const flag = ({water:8,character:2,ring:4,rigid:65,sphere:0})[spec.name] ?? 1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y*width+x)*4, active = x >= offset && x < offset+viewWidth;
    h0[i+3] = -1; h2[i+3] = half(-1);
    if (!active || spec.name === 'sky-after-hit') continue;
    h0.set(normal, i); h0[i+3] = plane / dot(ray(x,y), forward);
    h1.set([...color,0].map(half), i);
    h2.set([.82,0,flag,spec.name === 'sphere' ? 0 : -1].map(half), i);
    if (spec.name === 'nonfinite-depth') h0[i+3] = NaN;
    if (spec.name === 'nonfinite-normal') h0[i] = NaN;
    const edge = Math.abs(x-(offset+32)) + Math.abs(y-24) === 1;
    if (edge && spec.name === 'depth-edge') h0[i+3] += 2;
    if (edge && spec.name === 'color-edge') h1[i] = half(1);
    if (edge && spec.name === 'normal-edge') h0.set(unit(add(normal, mul(right, .8))), i);
  }
  const pixels = spec.expectedHit ? [-1,0,1].flatMap(y => [-1,0,1].map(x => [offset+32+x,24+y])) : [[offset+32,24]];
  const rays = new Float32Array(pixels.length*12), expected = [];
  for (let i = 0; i < pixels.length; i++) {
    const [x,y] = pixels[i], d = ray(x,y), distance = plane/dot(d,forward);
    let probe = add(camera, mul(d,distance));
    const travel = spec.name === 'ray-limit' ? 500 : 8;
    let origin = add(probe, mul(forward,-travel)), direction = forward;
    if (spec.name === 'behind-surface') { origin = add(probe,mul(forward,2)); direction = mul(forward,-1); }
    if (spec.name === 'offscreen') { origin = add(camera,add(mul(right,100),mul(forward,2))); probe = add(origin,mul(forward,8)); }
    if (spec.name === 'zero-direction') direction = [0,0,0];
    if (spec.name === 'nonfinite-origin') origin = [NaN,0,0];
    rays.set([...origin,0,...direction,0,...probe,0],i*12);
    const invalidProjection = ['offscreen','invalid-basis','nonfinite-fov','fractional-eye','tiny-view','outside-view'].includes(spec.name);
    expected.push({ hit: spec.expectedHit, t: travel, pixel: invalidProjection ? null : [x,y], normal, color });
  }
  return { width,height,uniform,rays,textures:[h0,h1,h2,h3],expected,
    meta: { eyeOffset: offset, coverageIndex: phase, rayYSign: ySign, camera, planeDistance: plane } };
}

export function checkScreenHitWords(values, expected) {
  if (values.length !== expected.length*16) throw Error('Output extent');
  let hits = 0, fallback = 0;
  for (let i = 0; i < expected.length; i++) {
    const row = values.subarray(i*16,(i+1)*16), e = expected[i];
    if (![...row].every(Number.isFinite) || row[11] !== 1001+i || row[15] !== 2001+i) throw Error('Producer completion/poison at row '+i);
    if (e.hit) {
      if (!(row[0] > 0) || Math.abs(row[0]-e.t) > .2 || row[0] !== row[1]) throw Error('Expected screen hit row '+i+': '+row[0]);
      if (e.normal.some((n,k)=>Math.abs(row[4+k]-n)>1e-4) || e.color.some((c,k)=>Math.abs(row[8+k]-c)>1e-4)) throw Error('Hit material/normal row '+i);
      hits++;
    } else {
      if (row[0] !== -1 || row[1] !== 777) throw Error('Expected world fallback row '+i+': '+row[0]+','+row[1]);
      fallback++;
    }
    if (e.pixel) {
      if (row[7] !== 1 || Math.abs(row[2]-e.pixel[0])>.15 || Math.abs(row[3]-e.pixel[1])>.15) throw Error('Projection identity row '+i);
    } else if (row[7] !== 0) throw Error('Out-of-eye projection admitted row '+i);
  }
  return { hits, fallback };
}
