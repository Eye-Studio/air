const dot=(a,b)=>a.reduce((sum,v,i)=>sum+v*b[i],0);

/** Classify actual primary hits inside the authored door-floor region. This is
 * a selected receiver measurement, not a substitute visibility/lighting model.
 */
export function analyzeEarthHouseFloor({fixture,hit,images}){
 const {width:W,height:H,camera,layout,east,north,up}=fixture;
 if(hit.length!==W*H*16)throw Error('Earth image hit dimensions changed');
 for(const role of ['direct','legacy','indirect','cached'])
  if(images[role]?.length!==W*H*3)throw Error('Earth image radiance dimensions changed');
 const tan=Math.tan(camera.fov*Math.PI/360),pixels=[],sums={direct:0,legacy:0,indirect:0,cached:0};
 for(let i=0;i<W*H;i++){
  const distance=hit.readFloatLE(i*16+12),normal=[0,1,2].map(c=>hit.readFloatLE(i*16+c*4));
  if(!(distance>0)||dot(normal,up)<.98)continue;
  const x=i%W,y=Math.floor(i/W),uv=[(x+.5-W*.5)/H,(H*.5-y-.5)/H];
  const ray=camera.forward.map((v,c)=>v+tan*(uv[0]*camera.right[c]+uv[1]*camera.up[c]));
  const length=Math.hypot(...ray),position=camera.position.map((v,c)=>v+ray[c]/length*distance);
  const e=dot(position,east),n=dot(position,north);
  if(Math.abs(e-layout.centerE)>=layout.doorW*.45||n<layout.frontN-1.6||n>layout.frontN-.1)continue;
  pixels.push(i);
  for(const role of Object.keys(sums))for(let c=0;c<3;c++)sums[role]+=images[role][i*3+c]/3;
 }
 const mean=Object.fromEntries(Object.entries(sums).map(([role,value])=>[role,pixels.length?value/pixels.length:0]));
 return {pixelCount:pixels.length,pixels,mean,legacyFill:mean.legacy-mean.direct,
  physicalFill:mean.indirect-mean.direct,cachedFill:mean.cached-mean.direct,
  limits:'Authored doorway interior footprint and up-facing normal filter, not general semantic terrain classification or full-image quality acceptance.'};
}
