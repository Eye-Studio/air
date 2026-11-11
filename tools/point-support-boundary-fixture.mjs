import assert from 'node:assert/strict';
import {buildHeightEnvelope} from '../engine/world/height-envelope.mjs';
import {boundPointGridValues} from '../engine/world/point-grid-value-envelope.mjs';

export function pointSupportBoundaryFixture(bytes){
  assert.ok(Buffer.isBuffer(bytes)&&bytes.length%4===0);
  const packet=new Float32Array(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length));
  assert.equal(packet[0],4);
  const actor=packet[15],camera=packet[actor+37];
  const frames=[packet.slice(actor+4,actor+36),packet.slice(camera+4,camera+36)];
  const offsets=[packet[actor+2],packet[camera+2],packet.length];
  const negative=Float32Array.from({length:63},(_,i)=>Math.fround(-100-Math.sin(i*.4)*10));
  const synthetic=frames[0].slice();synthetic[7]=9;synthetic[11]=7;synthetic[15]=2;frames.push(synthetic);
  const field=Buffer.concat([bytes,Buffer.from(negative.buffer)]),data=new Float32Array(field.buffer.slice(field.byteOffset,field.byteOffset+field.length));
  const grids=frames.map((f,i)=>buildHeightEnvelope({data:data.subarray(offsets[i],offsets[i]+f[7]*f[11]),width:f[7],height:f[11]}));
  const contexts=[],cases=[];
  for(const[gridIndex,f]of frames.entries()){
    const x=f[7]-1,y=f[11]-1,mx=x/2,my=y/2,b=f[15]+1;
    const regions=[['left',-1,my-.5,1,my+.5],['right',x-1,my-.5,x+1,my+.5],
      ['top',mx-.5,-1,mx+.5,1],['bottom',mx-.5,y-1,mx+.5,y+1],
      ['corner00',-1,-1,1,1],['corner10',x-1,-1,x+1,1],['corner01',-1,y-1,1,y+1],['corner11',x-1,y-1,x+1,y+1],
      ['whole',-2,-2,x+2,y+2],['outside',-2,my-.5,-1,my+.5],['plateau',b,b,b+.25,b+.25],
      ['exact0',0,my,0,my],['exactLast',x,y,x,y]];
    for(const[name,x0,y0,x1,y1]of regions){
      const coordinates={status:'bounded',x:{min:x0,max:x1},y:{min:y0,max:y1},
        texels:{x0:Math.floor(x0),y0:Math.floor(y0),x1:Math.floor(x1)+2,y1:Math.floor(y1)+2}};
      const context=contexts.length,valueBound=boundPointGridValues({grid:grids[gridIndex],coordinates,blendCells:f[15],supportCrossings:true});
      assert.equal(valueBound.status,'bounded',name);
      contexts.push({name,gridIndex,dataOffset:offsets[gridIndex],frame:Array.from(f),coordinates,valueBound});
      for(const ax of [0,.25,.5,.75,1])for(const ay of [0,.25,.5,.75,1])
        cases.push({context,x:Math.fround(x0+(x1-x0)*ax),y:Math.fround(y0+(y1-y0)*ay)});
    }
  }
  const input=Buffer.alloc(cases.length*160);
  cases.forEach((c,i)=>{
    const context=contexts[c.context];context.frame.forEach((v,k)=>input.writeFloatLE(v,i*160+k*4));
    input.writeFloatLE(c.x,i*160+128);input.writeFloatLE(c.y,i*160+132);input.writeUInt32LE(context.dataOffset,i*160+144);
  });
  return{contexts,cases,input,field,negative:Buffer.from(negative.buffer)};
}

export function checkPointSupportBoundary(fixture,actual){
  assert.equal(actual.length,fixture.cases.length*16);let outside=0,inside=0,edge=0,negative=0,transitions=0,plateau=0;
  for(const[i,c]of fixture.cases.entries()){
    const v=fixture.contexts[c.context],at=i*16,x=actual.readFloatLE(at),y=actual.readFloatLE(at+4),h=actual.readFloatLE(at+8),w=actual.readFloatLE(at+12);
    assert.equal(x,c.x);assert.equal(y,c.y);assert.ok(Number.isFinite(h)&&Number.isFinite(w));
    assert.ok(v.valueBound.height.min<=h&&h<=v.valueBound.height.max,'Sample height enclosure');
    assert.ok(v.valueBound.weight.min<=w&&w<=v.valueBound.weight.max,'Sample weight enclosure');
    const lastX=v.frame[7]-1,lastY=v.frame[11]-1;
    if(x<0||y<0||x>lastX||y>lastY){outside++;assert.equal(h,0);assert.equal(w,0);}
    else{
      inside++;if(v.gridIndex===2){assert.ok(h<0);negative++;}else assert.ok(h>0);
      if(x===0||y===0||x===lastX||y===lastY){edge++;assert.equal(w,0);assert.notEqual(h,0);}
      const ex=Math.min(x,lastX-x),ey=Math.min(y,lastY-y);
      if(ex>0&&ey>0&&(ex<v.frame[15]||ey<v.frame[15])){
        // Authored fixture transition coordinates are well above underflow and
        // separated from the plateau; an allzero weight implementation fails.
        assert.ok(w>0&&w<1,'Positive transition weight witness');transitions++;
      }
      if(v.name==='plateau'){assert.equal(w,1,'Plateau weight witness');plateau++;}
    }
  }
  assert.ok(outside>0&&inside>0&&edge>0&&negative>0);
  assert.ok(transitions>0&&plateau>0);
  return{samples:fixture.cases.length,contexts:fixture.contexts.length,outside,inside,edge,negative};
}
