import {createSparseFilmFieldReference} from '../engine/water/liquid-sparse-film-reference.mjs';
import {createLiquidFilmSpec} from '../engine/water/liquid-film.mjs';

export function filmPatchFixture(heights=Array(9).fill(.01),origin=[0,0],pitch=.01){
  const words=new Uint32Array(32+4+9*4),f=new Float32Array(words.buffer);
  words.set([4,1,9,1]);f.set([pitch,.016],4);words.set([2,9],6);words.set([1,16,9],10);
  f.set([0,.1,0,0,0,0,0,1,0,0,0,0],16);words.set([origin[0]>>>0,0,origin[1]>>>0,0],32);
  for(let i=0;i<9;i++)f.set([heights[i],17,-23,0],36+i*4);
  return words;
}
const direction=(x,y,z)=>{const length=Math.hypot(x,y,z);return [x/length,y/length,z/length];};
const ray=(origin,dir,extra={})=>({origin,dir,tMin:0,tMax:.1,maxWork:65536,...extra});
export function filmRayFixtures(){
  const flat=filmPatchFixture(),ramp=filmPatchFixture([.01,.02,.03,.01,.02,.03,.01,.02,.03]);
  const h=Math.fround(1e-6),thin=filmPatchFixture(Array(9).fill(h),[-1,-1]);
  const pose=Float32Array.of(0,.1,0,0,0,0,0,1,0,0,0,0);
  const spec=createLiquidFilmSpec({footprintM:.016,floorY:0});
  const options={depositCapacity:8,referenceCapacity:512,tileCapacity:64,nodeCapacity:5184,pitch:.002,tileCells:8};
  const authored=createSparseFilmFieldReference(Float32Array.of(.03,.02,1e-6,0,.035,.023,2e-6,0),pose,spec,options).words;
  const empty=createSparseFilmFieldReference(new Float32Array(),pose,spec,options).words;
  const malformed=flat.slice();malformed[0]=3;
  const badPose=flat.slice();new Float32Array(badPose.buffer)[23]=2;
  const badNode=flat.slice();new Float32Array(badNode.buffer)[36]=NaN;
  return [
    {name:'flat vertical entry and inside exits',words:flat,rays:[ray([.005,.03,.005],[0,-1,0]),ray([.005,.005,.005],[0,1,0]),ray([.005,.005,.005],[0,-1,0]),ray([.04,.03,.04],[0,-1,0])]},
    {name:'wet outer faces close finite graph volume',words:flat,rays:[ray([-.005,.005,.005],[1,0,0]),ray([.005,.005,.005],[-1,0,0])]},
    {name:'corner contact misses and lateral boundary is classified',words:filmPatchFixture(Array(9).fill(1),[0,0],1),rays:[ray([-1,.5,1],[1,0,-1],{tMax:2}),ray([0,.5,1],[1,0,0],{tMax:3,knownOrigin:true})]},
    {name:'double root is not a medium crossing',words:filmPatchFixture([1.25,.75,.25,.75,1.25,1.75,.25,1.75,3.25],[0,0],1),rays:[ray([0,1,0],[1,0,1],{tMin:.125,tMax:.875})]},
    {name:'ramp geometric normals ignore unrelated packed slopes',words:ramp,rays:[ray([.005,.04,.005],[0,-1,0]),ray([.003,.03,.004],direction(.2,-1,.1))]},
    {name:'quadratic bilinear crossing returns exact graph normal',words:filmPatchFixture([.01,.01,.01,.01,.02,.03,.01,.03,.05]),rays:[ray([.002,.018,.003],direction(1,-1,1))]},
    {name:'negative thin film keeps next boundary after known origin',words:thin,rays:[ray([-.005,h,-.005],[0,-1,0],{knownOrigin:true}),ray([-.005,0,-.005],[0,1,0],{knownOrigin:true})]},
    {name:'dry graph and empty accepted field are misses',words:filmPatchFixture(Array(9).fill(0)),rays:[ray([.005,.03,.005],[0,-1,0])]},
    {name:'empty publication retains valid miss',words:empty,rays:[ray([.03,.02,.02],[0,-1,0])]},
    {name:'authored occupied graph vertical oblique and boundary rays',words:authored,rays:[ray([.03,.02,.02],[0,-1,0]),ray([.03,.02,.02],direction(.1,-1,.25)),ray([.032,.02,.024],[0,-1,0]),ray([.03,.001,.02],[0,1,0]),ray([.09,.02,.08],[0,-1,0])]},
    {name:'invalid header does not become a miss',words:malformed,rays:[ray([.005,.03,.005],[0,-1,0],{invalid:true})]},
    {name:'invalid pose does not become a miss',words:badPose,rays:[ray([.005,.03,.005],[0,-1,0],{invalid:true})]},
    {name:'nonfinite sampled height does not become a miss',words:badNode,rays:[ray([.005,.03,.005],[0,-1,0],{invalid:true})]},
    {name:'insufficient work reports exhaustion',words:authored,rays:[ray([.03,.02,.02],[0,-1,0],{maxWork:1,exhausted:true})]},
  ];
}
