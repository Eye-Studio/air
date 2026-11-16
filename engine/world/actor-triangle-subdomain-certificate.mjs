import {createActorTrianglePiecewiseGradient} from './actor-triangle-piecewise-gradient.mjs';
import {flags,snapshotTriangleInput} from './actor-triangle-reference-kernel.mjs';
import {interval} from './f64-reference-interval.mjs';

const bits=new DataView(new ArrayBuffer(8));
function dyadic(x){
  bits.setFloat64(0,x);
  const b=bits.getBigUint64(0),exponent=Number((b>>52n)&2047n);
  let n=(b&((1n<<52n)-1n))|(exponent?1n<<52n:0n);
  if(b>>63n)n=-n;
  return {n,e:exponent?exponent-1075:-1074};
}
function exactMidpoint(a,b,m){
  if(!Number.isFinite(m))return false;
  const x=dyadic(a),y=dyadic(b),z=dyadic(m);
  // Exact integer comparison of a+b and 2*m, including signed zero and
  // subnormals. A rounded floating sum is never used as the proof.
  const e=Math.min(x.e,y.e,z.e+1);
  return (x.n<<BigInt(x.e-e))+(y.n<<BigInt(y.e-e))===(z.n<<BigInt(z.e+1-e));
}
const counts=n=>Object.freeze({piecewise:n,taylor:0,total:n});
const unknown=(reason,extra={})=>Object.freeze({status:'unknown',reason,...flags,
  coverageProven:false,evaluations:counts(0),scalarSourceQueries:0,...extra});

/** Exactly ONE fixed four-child covering of the same closed planar triangle.
 * Child vertices are used only after all nine midpoint identities are proved.
 * No geometry solve, adaptive recursion, Taylor intersection or runtime owner.
 */
export function createActorTriangleSubdomainCertificate(packet){
  if(arguments.length!==1)throw TypeError('Only a packet is accepted; subdivision/cell caps are fixed');
  // The existing factory makes the sole owned/schema-validated packet copy.
  const piecewise=createActorTrianglePiecewiseGradient(packet);
  return Object.freeze({...flags,assess(input={}){
    const args=snapshotTriangleInput(input),vertices=args?.vertices;
    if(!Array.isArray(vertices)||vertices.length!==3||!vertices.every(v=>
      Array.isArray(v)&&v.length===3&&v.every(Number.isFinite)))return unknown('Finite triangle metadata required');
    const midpoints=[],edges=[[0,1],[1,2],[2,0]];
    let exactComponents=0;
    for(const [i,j]of edges){
      const midpoint=[];
      for(let k=0;k<3;k++){
        const a=vertices[i][k],b=vertices[j][k],sum=a+b;
        // Finite inputs can overflow their sum even when the mean is finite.
        const m=Number.isFinite(sum)?sum/2:a/2+b/2;
        midpoint.push(m);if(exactMidpoint(a,b,m))exactComponents++;
      }
      midpoints.push(Object.freeze(midpoint));
    }
    const midpointChecks=Object.freeze({checked:9,exact:exactComponents});
    if(exactComponents!==9)return unknown('Nonrepresentable exact edge midpoint',{midpointChecks});
    vertices.forEach(Object.freeze);
    const [a,b,c]=vertices,[ab,bc,ca]=midpoints;
    // Exact edge halves yield a closed union equal to the original triangle,
    // also for degenerate triangles. No gap from rounded replacement geometry.
    const domains=[[a,ab,ca],[ab,b,bc],[ca,bc,c],[ab,bc,ca]];
    const children=Object.freeze(domains.map(v=>{
      const triangle=Object.freeze(v);
      return Object.freeze({vertices:triangle,result:piecewise.assess({...args,vertices:triangle})});
    }));
    const metadata={midpointChecks,midpoints:Object.freeze(midpoints),coverageProven:true,
      children,evaluations:counts(4),scalarSourceQueries:0};
    if(children.some(c=>c.result.status!=='bounded'))return unknown('At least one child field domain is unknown',metadata);
    const residual=interval(Math.min(...children.map(c=>c.result.residual.min)),
      Math.max(...children.map(c=>c.result.residual.max)));
    return Object.freeze({status:'bounded',...flags,...metadata,residual,
      scope:'Real-reference field hull of four exact same-plane subdomains; no approximation/root/runtime certificate'});
  }});
}
