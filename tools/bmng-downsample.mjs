/** Pure offline BMNG 2x2 child-to-parent downsample (linear-light sRGB). */

const EDGE = 512;
const QUAD = 256;
const BYTES = EDGE * EDGE * 4;
const KEYS = Object.freeze(['north-west', 'north-east', 'south-west', 'south-east']);
const ORIGIN = Object.freeze({
  'north-west': [0, 0],
  'north-east': [QUAD, 0],
  'south-west': [0, QUAD],
  'south-east': [QUAD, QUAD],
});

const decode = Float64Array.from({ length: 256 }, (_, value) => {
  const s = value / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
});
const encode = Uint8Array.from({ length: 65536 }, (_, value) => {
  const s = value / 65535;
  return Math.round(255 * (s <= 0.0031308 ? 12.92 * s : 1.055 * s ** (1 / 2.4) - 0.055));
});

function isBytes(data) {
  return data instanceof Uint8Array;
}

function validateChild(key, child) {
  if (!child || typeof child !== 'object') throw TypeError(`BMNG child ${key}`);
  if (child.width !== EDGE || child.height !== EDGE) throw RangeError(`BMNG child ${key} dimensions`);
  const { data } = child;
  if (!isBytes(data) || data.length !== BYTES) throw TypeError(`BMNG child ${key} data`);
  for (let i = 3; i < BYTES; i += 4) {
    if (data[i] !== 255) throw RangeError(`BMNG child ${key} alpha`);
  }
}

/**
 * Downsample four opaque 512x512 RGBA children into one opaque 512x512 parent.
 * Each output quadrant is 256x256; each parent pixel averages a 2x2 child block in linear light.
 * @param {Record<string, {width:number,height:number,data:Uint8Array}>} children
 * @returns {Uint8Array}
 */
export function downsampleBmngChildren(children) {
  if (!children || typeof children !== 'object' || Array.isArray(children)) throw TypeError('BMNG children');
  if (Object.keys(children).some(key => !KEYS.includes(key))) throw TypeError('BMNG children unexpected key');
  for (const key of KEYS) {
    if (!(key in children)) throw TypeError(`BMNG children missing ${key}`);
    validateChild(key, children[key]);
  }
  const out = new Uint8Array(BYTES);
  for (const key of KEYS) {
    const src = children[key].data;
    const [ox, oy] = ORIGIN[key];
    for (let py = 0; py < QUAD; py++) {
      const sy = py * 2;
      for (let px = 0; px < QUAD; px++) {
        const sx = px * 2;
        const i0 = (sy * EDGE + sx) * 4;
        const i1 = i0 + 4;
        const i2 = ((sy + 1) * EDGE + sx) * 4;
        const i3 = i2 + 4;
        const dest = ((oy + py) * EDGE + (ox + px)) * 4;
        for (let c = 0; c < 3; c++) {
          const linear =
            (decode[src[i0 + c]] + decode[src[i1 + c]] + decode[src[i2 + c]] + decode[src[i3 + c]]) * 0.25;
          out[dest + c] = encode[Math.max(0, Math.min(65535, Math.round(linear * 65535)))];
        }
        out[dest + 3] = 255;
      }
    }
  }
  return out;
}
