import { createOpticalEvidenceReader } from './optical-evidence-reader.mjs';

const add=(a,b)=>a.map((v,i)=>v+b[i]), sub=(a,b)=>a.map((v,i)=>v-b[i]);
const mul=(a,s)=>a.map(v=>v*s), dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
const length=a=>Math.hypot(...a), unit=a=>mul(a,1/length(a));
const reflect=(d,n)=>sub(d,mul(n,2*dot(d,n)));

/** Independent geometric fixtures. The finite secondary point is mirrored
 * across the known fixed plane; it is not inferred from t1+t2. */
export async function loadPlanarOpticalCases() {
  const cases=[];
  for(const [label,n,plane,x] of [
    ['floor',[0,1,0],[0,0,0],[2,3,8]],
    ['rotated',unit([1,2,-1]),[13,-7,20],[18,-1,26]],
  ]) {
    const virtual=sub(x,mul(n,2*(dot(sub(x,plane),n)-.005)));
    const center=add(plane,mul(n,2));
    const right=unit(Math.abs(n[0])<.8?[0,-n[2],n[1]]:[-n[1],n[0],0]);
    const up=unit([n[1]*right[2]-n[2]*right[1],n[2]*right[0]-n[0]*right[2],n[0]*right[1]-n[1]*right[0]]);
    for(let i=0;i<64;i++) {
      const angle=i*2.399963229728653, radius=.15*Math.sqrt((i+.5)/64);
      const camera=add(center,add(mul(right,Math.cos(angle)*radius),mul(up,Math.sin(angle)*radius)));
      const rd=unit(sub(virtual,camera)), t1=dot(sub(plane,camera),n)/dot(rd,n);
      const q=add(camera,mul(rd,t1)), origin=add(q,mul(n,.01)), reflected=reflect(rd,n);
      const t2=dot(sub(x,origin),reflected);
      if(!(t1>0&&t2>0)||length(sub(add(origin,mul(reflected,t2)),x))>1e-10)throw Error('Bad independent fixture');
      cases.push({label:`${label}-${i}`,valid:true,virtualRelative:sub(virtual,camera),
        words:[...camera,t1,...rd,t2,...n,.01,...origin,.001,...reflected,.0001,...plane,1,...n,1]});
    }
  }
  const valid=cases[0];
  for(const [label,word,value] of [
    ['uncertified',23,0],['not-mirror',27,0],['secondary-miss',7,-1],
    ['primary-miss',3,-1],['wrong-oriented-normal',25,-1],['offset-path',16,.2],
    ['wrong-plane',21,1],['wrong-origin',13,2],['invalid-tolerance',15,0],
    ['oversized-tolerance',15,1],['nan',0,NaN],['infinite',7,Infinity],
  ]) {const words=[...valid.words];words[word]=value;cases.push({label,words,valid:false});}
  const archive=await createOpticalEvidenceReader(new URL('../../docs/evidence/optical-transport-aov-20261108/',import.meta.url));
  const scene=await createOpticalEvidenceReader(new URL('../../docs/evidence/optical-scheduling-lab-20261108/',import.meta.url));
  const boxes=await scene.readArtifact('executed-binding6.bin');
  const report=JSON.parse(await archive.readArtifact('report.json'));
  let eligible=0;
  for(const record of report.records) {
    const paths=await archive.readArtifact(`${record.cameraCase}-${record.phase}-specular-aov.bin`);
    for(let at=0;at<paths.length;at+=512) {
      const row=i=>[0,1,2,3].map(c=>paths.readFloatLE(at+i*16+c*4));
      const status=row(0), normal=row(1), camera=row(2), ray=row(3), flags=row(5), origin=row(6), reflected=row(7), secondary=row(9);
      if(status[2]!==1||flags[3]!==0||origin[3]!==-1||!(secondary[3]>0))continue;
      const q=add(camera.slice(0,3),mul(ray.slice(0,3),normal[3]));
      let certificate;
      for(let b=0;b<boxes.length;b+=96) {
        const vec=offset=>[0,1,2].map(c=>boxes.readFloatLE(b+offset+c*4));
        const center=vec(0), axes=[unit(vec(16)),unit(vec(32)),unit(vec(48))];
        const extents=[12,28,44].map(offset=>boxes.readFloatLE(b+offset));
        if(!axes.flat().every(Number.isFinite)||!extents.every(v=>Number.isFinite(v)&&v>0))continue;
        const local=axes.map(axis=>dot(sub(q,center),axis));
        if(local.some((v,i)=>Math.abs(v)>extents[i]+.001))continue;
        for(let axis=0;axis<3;axis++)for(const sign of [-1,1]) {
          const n=mul(axes[axis],sign);
          if(Math.abs(local[axis]-sign*extents[axis])>.001||length(sub(n,normal.slice(0,3)))>.0001)continue;
          certificate={point:add(center,mul(n,extents[axis])),normal:n};
        }
      }
      if(!certificate)continue;
      const n=certificate.normal, p=certificate.point, x=add(origin.slice(0,3),mul(reflected.slice(0,3),secondary[3]));
      const virtual=sub(x,mul(n,2*(dot(sub(x,p),n)-.005)));
      cases.push({label:`actual-${record.cameraCase}-${record.phase}-${at/512}`,valid:true,virtualRelative:sub(virtual,camera.slice(0,3)),
        words:[...camera.slice(0,3),normal[3],...ray.slice(0,3),secondary[3],...normal.slice(0,3),.01,
          ...origin.slice(0,3),.001,...reflected.slice(0,3),.0001,...p,1,...n,1]});
      eligible++;
    }
  }
  if(eligible<100)throw Error('Actual planar path coverage absent');
  return {cases,eligible};
}
