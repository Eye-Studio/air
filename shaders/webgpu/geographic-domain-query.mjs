/** OFF arithmetic component. Requires f32IntervalCoreWgsl once in the module.
 * x/y/z enclose the ENTIRE canonical virtual ray segment, not one receiver.
 * Each slope interval encloses tan(boundary angle) in a positive-Z chart.
 * Caller owns those enclosures, chart identity, generation and source coverage.
 * No bindings, approximate transcendental calls or renderer activation. */
export const geographicDomainQueryWgsl = `
fn geographicDomainSquare(v:vec2f)->vec2f {
 if(!airIvValid(v)){return airIvInvalid();}
 let low=select(min(abs(v.x),abs(v.y)),0.0,v.x<=0.0&&v.y>=0.0);
 let high=max(abs(v.x),abs(v.y));
 let a=airIvMul(airIvPoint(low),airIvPoint(low));
 let b=airIvMul(airIvPoint(high),airIvPoint(high));
 if(!airIvValid(a)||!airIvValid(b)){return airIvInvalid();}
 return vec2f(max(0.0,a.x),b.y);
}
fn geographicDomainContains(x:vec2f,y:vec2f,z:vec2f,
 latitudeLow:vec2f,latitudeHigh:vec2f,longitudeLow:vec2f,longitudeHigh:vec2f)->bool {
 if(!airIvValid(x)||!airIvValid(y)||!airIvValid(z)||!(z.x>0.0)
   ||!airIvValid(latitudeLow)||!airIvValid(latitudeHigh)
   ||!airIvValid(longitudeLow)||!airIvValid(longitudeHigh)
   ||!(latitudeLow.y<latitudeHigh.x)||!(longitudeLow.y<longitudeHigh.x)){return false;}
 let horizontal=airIvSqrt(airIvAdd(geographicDomainSquare(x),geographicDomainSquare(z)));
 let latitudeSlope=airIvDiv(y,horizontal);
 let longitudeSlope=airIvDiv(x,z);
 if(!airIvValid(latitudeSlope)||!airIvValid(longitudeSlope)){return false;}
 return latitudeSlope.x>latitudeLow.y&&latitudeSlope.y<latitudeHigh.x
   &&longitudeSlope.x>longitudeLow.y&&longitudeSlope.y<longitudeHigh.x;
}
`;
