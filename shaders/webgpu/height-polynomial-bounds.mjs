/** OFF signed-weight height polynomial component. Requires interval core only.
 * Inputs enclose actual F32 heights in [-12000,12000] and weights in
 * [-.25,1.25]. No output clamp: A+C-P and signed extrapolation are intentional.
 * Interval evaluation of all distinct multiaffine corners encloses the REAL
 * expanded polynomial. This is not an assertion that rounded extrema occur at
 * corners: add a separate UNIFORM error reserve for the declared source graph
 * mix(P,A,a)+(C-P)*w*m and accurate fusion/reassociation of its expanded terms.
 *
 * u=2^-23. Relative coefficient 128u=2^-16 exceeds gamma64. FTZ coefficient
 * 128*minNormal exceeds 64*minNormal/(1-64u). S bounds absolute terms, not the
 * cancelling result. B=max(1,2|P|+|A|+|C|) is UNWEIGHTED, so flushing w*m
 * before multiplication by C is covered. K=(1+|a|)(1+|w|)(1+|m|) bounds
 * remaining-factor amplification. Interval upper endpoints cover evaluation
 * of S/B/K/reserves and final expansion. Invalid/overflow propagates.
 * At most 64 declared source rounding/input/output events, no arbitrary added
 * cancelling terms/rescalings or coordinate/smoothstep/bilinear certification.
 * Duplicate endpoint enumeration is the only shortcut. No bindings, runtime
 * registration, GPU proof, or universal WGSL/visibility certificate.
 */
export const heightPolynomialBoundsWgsl = `
fn airIvHeightPolynomialCorner(p:vec2f,a:vec2f,c:vec2f,alpha:vec2f,w:vec2f,m:vec2f)->vec2f {
  let pa=airIvMul(p,alpha);let aa=airIvMul(a,alpha);
  let cwm=airIvMul(airIvMul(c,w),m);let pwm=airIvMul(airIvMul(p,w),m);
  return airIvSub(airIvAdd(airIvAdd(airIvSub(p,pa),aa),cwm),pwm);
}
fn airHeightPolynomialBounds(parent:vec2f,actor:vec2f,camera:vec2f,actorWeight:vec2f,cameraWeight:vec2f,mask:vec2f)->vec2f {
  let inputs=array<vec2f,6>(parent,actor,camera,actorWeight,cameraWeight,mask);
  var counts:array<u32,6>;var cornerCount=1u;
  for(var i=0u;i<6u;i++){
    if(!airIvValid(inputs[i])){return airIvInvalid();}
    if(i<3u){
      if(inputs[i].x < -12000.0||inputs[i].y>12000.0){return airIvInvalid();}
    }else{
      if(inputs[i].x < -0.25||inputs[i].y>1.25){return airIvInvalid();}
    }
    counts[i]=select(1u,2u,inputs[i].x!=inputs[i].y);cornerCount*=counts[i];
  }
  var reference=airIvInvalid();var have=false;
  for(var cornerIndex=0u;cornerIndex<cornerCount;cornerIndex++){
    var remaining=cornerIndex;var v:array<vec2f,6>;
    for(var i=0u;i<6u;i++){
      let endpoint=remaining%counts[i];remaining=remaining/counts[i];
      v[i]=airIvPoint(inputs[i][endpoint]);
    }
    let corner=airIvHeightPolynomialCorner(v[0],v[1],v[2],v[3],v[4],v[5]);
    if(!airIvValid(corner)){return airIvInvalid();}
    if(have){reference=airIvHull(reference,corner);}else{reference=corner;}have=true;
  }
  var magnitude:array<vec2f,6>;
  for(var i=0u;i<6u;i++){magnitude[i]=airIvPoint(max(abs(inputs[i].x),abs(inputs[i].y)));}
  let p=magnitude[0];let a=magnitude[1];let c=magnitude[2];
  let alpha=magnitude[3];let w=magnitude[4];let m=magnitude[5];let one=airIvPoint(1.0);
  let wm=airIvMul(w,m);
  let scale=airIvAdd(airIvAdd(airIvMul(p,airIvAdd(airIvAdd(one,alpha),wm)),airIvMul(a,alpha)),airIvMul(airIvMul(c,w),m));
  let unweighted=airIvAdd(airIvAdd(airIvMul(airIvPoint(2.0),p),a),c);
  if(!airIvValid(unweighted)){return airIvInvalid();}
  let base=airIvPoint(max(1.0,unweighted.y));
  let amplification=airIvMul(airIvMul(airIvAdd(one,alpha),airIvAdd(one,w)),airIvAdd(one,m));
  let flushScale=airIvMul(base,amplification);
  let reserve=airIvAdd(airIvMul(scale,airIvPoint(0.0000152587890625)),
    airIvMul(flushScale,airIvPoint(1.504632769052528e-36)));
  if(!airIvValid(reference)||!airIvValid(reserve)){return airIvInvalid();}
  return airIvAdd(reference,vec2f(-reserve.y,reserve.y));
}
`;
