import test from 'node:test';
import assert from 'node:assert/strict';
import * as f from '../engine/world/f64-reference-interval.mjs';

// Independent exact rational oracle for finite IEEE binary64 values.
function q(x){
  const bytes=new DataView(new ArrayBuffer(8));bytes.setFloat64(0,x);
  const high=bytes.getUint32(0),low=bytes.getUint32(4),exponent=(high>>>20)&2047;
  let n=(BigInt(high&0xfffff)<<32n)|BigInt(low);
  if(exponent)n+=1n<<52n;if(high>>>31)n=-n;
  const power=exponent?exponent-1023-52:-1074;
  return power>=0?[n<<BigInt(power),1n]:[n,1n<<BigInt(-power)];
}
const add=(a,b)=>[a[0]*b[1]+b[0]*a[1],a[1]*b[1]];
const mul=(a,b)=>[a[0]*b[0],a[1]*b[1]];
const div=(a,b)=>b[0]<0?[-a[0]*b[1],-a[1]*b[0]]:[a[0]*b[1],a[1]*b[0]];
const compare=(a,b)=>a[0]*b[1]<b[0]*a[1]?-1:a[0]*b[1]>b[0]*a[1]?1:0;
function encloses(bound,value){assert.ok(compare(q(bound.min),value)<=0);assert.ok(compare(q(bound.max),value)>=0);}

test('reference arithmetic encloses exact rational corners including cancellation and underflow',()=>{
  const values=[-6371000,-1,-.1,-Number.MIN_VALUE,0,Number.MIN_VALUE,2**-1022,.1,1,6371000,1e-200,1e100];
  for(const a of values)for(const b of values){
    const x=f.interval(a,a),y=f.interval(b,b);
    encloses(f.add(x,y),add(q(a),q(b)));
    encloses(f.sub(x,y),add(q(a),[-q(b)[0],q(b)[1]]));
    encloses(f.mul(x,y),mul(q(a),q(b)));
    if(b!==0&&Number.isFinite(a/b))encloses(f.div(x,y),div(q(a),q(b)));
  }
  const a=f.interval(-3,5),b=f.interval(-7,-2);
  for(const x of [-3,5])for(const y of [-7,-2]){
    encloses(f.mul(a,b),mul(q(x),q(y)));encloses(f.div(a,b),div(q(x),q(y)));
  }
});

test('sqrt endpoints are verified against exact rational squares over binary64 scale',()=>{
  for(const value of [0,Number.MIN_VALUE,2**-1022,1e-200,.1,1,2,3,6371000,1e100,Number.MAX_VALUE]){
    const result=f.sqrt(f.interval(value,value));
    assert.ok(result.min>=0);
    assert.ok(compare(mul(q(result.min),q(result.min)),q(value))<=0);
    assert.ok(compare(mul(q(result.max),q(result.max)),q(value))>=0);
  }
  const range=f.sqrt(f.interval(2,3));
  assert.ok(range.min<Math.sqrt(2)&&range.max>Math.sqrt(3));
});

test('unsupported domains fail closed and intervals retain f64 rather than f32 precision',()=>{
  const x=6371000.000001,result=f.interval(x,x);assert.equal(result.min,x);
  assert.notEqual(result.min,Math.fround(x));assert.ok(Object.isFrozen(result));
  for(const invoke of [()=>f.interval(NaN,1),()=>f.interval(2,1),()=>f.sqrt(f.interval(-1,2)),
    ()=>f.div(f.interval(1,1),f.interval(-1,1)),()=>f.mul(f.interval(1e300,1e300),f.interval(1e300,1e300)),
    ()=>f.add(f.interval(Number.MAX_VALUE,Number.MAX_VALUE),f.interval(0,0))])assert.throws(invoke,RangeError);
});

test('sqrt verifies a displaced estimate and rejects estimates outside its bounded repair budget',()=>{
  const original=Math.sqrt;
  try{
    Math.sqrt=x=>{
      const bytes=new DataView(new ArrayBuffer(8));bytes.setFloat64(0,original(x));
      bytes.setBigUint64(0,bytes.getBigUint64(0)+2n);return bytes.getFloat64(0);
    };
    const result=f.sqrt(f.interval(2,2));
    assert.ok(compare(mul(q(result.min),q(result.min)),q(2))<=0);
    assert.ok(compare(mul(q(result.max),q(result.max)),q(2))>=0);
    Math.sqrt=x=>original(x)*1.001;
    assert.throws(()=>f.sqrt(f.interval(2,2)),/could not be verified/);
  }finally{Math.sqrt=original;}
  encloses(f.add(f.interval(-0,-0),f.interval(0,0)),q(0));
});
