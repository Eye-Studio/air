// Real-reference bounds only. This does not model WGSL rounding or FTZ.
const storage=new ArrayBuffer(8),view=new DataView(storage);
const SIGN=1n<<63n,FRACTION=(1n<<52n)-1n;
const fail=message=>{throw RangeError('F64 reference interval: '+message);};

function neighbor(value,up){
  if(!Number.isFinite(value))fail('nonfinite result');
  if(value===0)return up?Number.MIN_VALUE:-Number.MIN_VALUE;
  view.setFloat64(0,value);
  const bits=view.getBigUint64(0);
  view.setBigUint64(0,bits+((value>0)===up?1n:-1n));
  const result=view.getFloat64(0);
  if(!Number.isFinite(result))fail('outward overflow');
  return result;
}

export function interval(min,max){
  if(!Number.isFinite(min)||!Number.isFinite(max)||min>max)fail('finite ordered bounds required');
  return Object.freeze({min,max});
}
const checked=value=>interval(value?.min,value?.max);
const rounded=(min,max)=>interval(neighbor(min,false),neighbor(max,true));

export function add(a,b){a=checked(a);b=checked(b);return rounded(a.min+b.min,a.max+b.max);}
export function sub(a,b){a=checked(a);b=checked(b);return rounded(a.min-b.max,a.max-b.min);}
export function mul(a,b){
  a=checked(a);b=checked(b);
  const v=[a.min*b.min,a.min*b.max,a.max*b.min,a.max*b.max];
  return rounded(Math.min(...v),Math.max(...v));
}
export function div(a,b){
  a=checked(a);b=checked(b);
  if(b.min<=0&&b.max>=0)fail('divisor contains zero');
  const v=[a.min/b.min,a.min/b.max,a.max/b.min,a.max/b.max];
  return rounded(Math.min(...v),Math.max(...v));
}

function dyadic(value){
  view.setFloat64(0,value);
  const bits=view.getBigUint64(0),exponent=Number((bits>>52n)&2047n);
  const mantissa=(bits&FRACTION)|(exponent?1n<<52n:0n);
  return {n:bits&SIGN?-mantissa:mantissa,e:exponent?exponent-1075:-1074};
}
function compareSquare(value,target){
  const a=dyadic(value),b=dyadic(target),e=Math.min(a.e*2,b.e);
  const left=a.n*a.n<<BigInt(a.e*2-e),right=b.n<<BigInt(b.e-e);
  return left<right?-1:left>right?1:0;
}
function rootBounds(value){
  if(value===0)return interval(0,0);
  const estimate=Math.sqrt(value);
  let min=Math.max(0,neighbor(estimate,false)),max=neighbor(estimate,true);
  // Verify exact dyadic squares instead of assuming Math.sqrt's error in ULPs.
  for(let i=0;i<4;i++){
    const low=compareSquare(min,value),high=compareSquare(max,value);
    if(low<=0&&high>=0)return interval(min,max);
    if(low>0)min=Math.max(0,neighbor(min,false));
    if(high<0)max=neighbor(max,true);
  }
  return fail('sqrt bracket could not be verified');
}
export function sqrt(a){
  a=checked(a);if(a.min<0)fail('negative sqrt domain');
  return interval(rootBounds(a.min).min,rootBounds(a.max).max);
}
export function dot3(a,b){
  if(!Array.isArray(a)||!Array.isArray(b)||a.length!==3||b.length!==3)fail('three component vectors required');
  return add(add(mul(a[0],b[0]),mul(a[1],b[1])),mul(a[2],b[2]));
}
