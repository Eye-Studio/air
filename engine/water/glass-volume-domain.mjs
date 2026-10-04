const bits = new DataView(new ArrayBuffer(8));
function next(value,up) {
  if (value===0) return up ? Number.MIN_VALUE : -Number.MIN_VALUE;
  bits.setFloat64(0,value);
  bits.setBigUint64(0,bits.getBigUint64(0)+((value>0)===up ? 1n : -1n));
  return bits.getFloat64(0);
}
const product = (a,b,up) => a===0 || b===0 ? 0 : a===1 ? b : a===-1 ? -b : next(a*b,up);
function sum(a,b,up) {
  const value=a+b,virtualB=value-a,error=(a-(value-virtualB))+(b-virtualB);
  return (up && error>0) || (!up && error<0) ? next(value,up) : value;
}

/** Fixed material exclusion, not an iso-shifted liquid scalar. Row-major 3x4 transform. */
export function validateLiquidGlassDomain(glass = null) {
  if (glass===null) return null;
  if (!glass || typeof glass!=='object') throw new TypeError('glass volume domain required');
  const dimensions = ['innerRadius','outerRadius','height','bottomThickness'].map(k => glass[k]);
  if (!dimensions.every(v => Number.isFinite(v) && Math.fround(v)===v && v>0 && v<=4096)
    || dimensions[0]>=dimensions[1] || dimensions[3]>=dimensions[2]) throw new RangeError('invalid glass volume dimensions');
  const raw = glass.worldToVessel;
  if ((!Array.isArray(raw) && !(raw instanceof Float32Array)) || raw.length!==12) throw new TypeError('glass transform needs12 canonical f32 values');
  const matrix = Array.from(raw);
  if (!matrix.every(v => Number.isFinite(v) && Math.fround(v)===v)
    || matrix.some((v,i) => Math.abs(v)>(i%4===3 ? 4096 : 1))) throw new RangeError('invalid glass volume transform');
  for (let i=0;i<3;i++) for (let j=0;j<3;j++) {
    const dot = [0,1,2].reduce((s,k) => s+matrix[i*4+k]*matrix[j*4+k],0);
    if (Math.abs(dot-(i===j ? 1 : 0))>2e-5) throw new RangeError('glass transform must be rigid');
  }
  const [a,b,c,,d,e,f,,g,h,i] = matrix;
  if (Math.abs(a*(e*i-f*h)-b*(d*i-f*g)+c*(d*h-e*g)-1)>2e-5) throw new RangeError('glass transform must be proper');
  return Object.freeze({innerRadius:dimensions[0],outerRadius:dimensions[1],height:dimensions[2],bottomThickness:dimensions[3],
    worldToVessel:Object.freeze(matrix)});
}

/** 0 mixed, 1 wholly outside material, 2 wholly inside material. */
function localBoxRanges(glass,low,high) {
  return Array.from({length:3},(_,row) => {
    const m = glass.worldToVessel; let lo=m[row*4+3],hi=lo;
    for (let axis=0;axis<3;axis++) {
      const c=m[row*4+axis];
      lo=sum(lo,product(c,c<0 ? high[axis] : low[axis],false),false);
      hi=sum(hi,product(c,c<0 ? low[axis] : high[axis],true),true);
    }
    return [lo,hi];
  });
}

export function glassVolumeSplitWeights(glass,low,high) {
  const [yLow,yHigh]=localBoxRanges(glass,low,high)[1];
  const vertical=[0,glass.bottomThickness,glass.height].some(y => yLow<y && yHigh>y);
  return low.map((lo,k) => (high[k]-lo)*(Math.hypot(glass.worldToVessel[k],glass.worldToVessel[8+k])
    +(vertical ? Math.abs(glass.worldToVessel[4+k]) : 0)));
}

export function classifyGlassVolumeBox(glass,low,high) {
  const ranges = localBoxRanges(glass,low,high);
  const square = ([lo,hi]) => [lo<=0 && hi>=0 ? 0 : Math.max(0,Math.min(product(lo,lo,false),product(hi,hi,false))),
    Math.max(product(lo,lo,true),product(hi,hi,true))];
  const x=square(ranges[0]),z=square(ranges[2]);
  const radialLow=Math.max(0,sum(x[0],z[0],false)),radialHigh=sum(x[1],z[1],true);
  const inner2=glass.innerRadius**2,outer2=glass.outerRadius**2,[yLow,yHigh]=ranges[1];
  // Boundary-only contact has zero volume; do not invent a numerical solid skin.
  if (yHigh<=0 || yLow>=glass.height || radialLow>=outer2
    || (yLow>=glass.bottomThickness && radialHigh<=inner2)) return 1;
  if (yLow>=0 && yHigh<=glass.height && radialHigh<=outer2
    && (yHigh<=glass.bottomThickness || radialLow>=inner2)) return 2;
  return 0;
}

export function bisectGlassVolumeBox(low,high,axis,child) {
  return {
    spaceLo:low.map((lo,k) => k===axis && child===1 ? sum(lo*.5,high[k]*.5,false) : lo),
    spaceHi:high.map((hi,k) => k===axis && child===0 ? sum(low[k]*.5,hi*.5,true) : hi),
  };
}
