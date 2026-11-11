import assert from 'node:assert/strict';
import {buildHeightEnvelopeGpuPacket} from '../engine/world/height-envelope-gpu-packet.mjs';
import {buildHeightEnvelope} from '../engine/world/height-envelope.mjs';
import {buildPlanetHeightEnvelopes} from '../engine/world/planet-height-envelope.mjs';

export function heightEnvelopeQueryFixture(field){
  const p=new Float32Array(field.buffer.slice(field.byteOffset,field.byteOffset+field.length)),world=buildPlanetHeightEnvelopes(p);
  const specs=[{name:'parent',offset:16,width:p[2],height:p[3],periodicX:true}];
  if(p[9])specs.push({name:'fine',offset:p[9],width:602,height:602,periodicX:false});
  const actor=p[15],camera=p[actor+37];
  for(const[name,d]of [['actor',actor],['camera',camera]])if(d)specs.push({name,offset:d+40,width:p[d+11],height:p[d+15],periodicX:false});
  const grids=specs.map(s=>({...s,data:p.subarray(s.offset,s.offset+s.width*s.height),reference:world.getGrid(s.name)}));
  for(const s of [{name:'odd',width:7,height:5,data:new Float32Array(Array.from({length:35},(_,i)=>(i*19)%35-17)),periodicX:true},
    {name:'subnormal',width:2,height:1,data:new Float32Array([-(2**-140),2**-140]),periodicX:false},
    {name:'singleton',width:1,height:1,data:new Float32Array([-37]),periodicX:false}])grids.push({...s,reference:buildHeightEnvelope(s)});
  const packets=[],cases=[];let words=0,seed=19771;
  const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/2**32;};
  for(const g of grids){
    const packet=buildHeightEnvelopeGpuPacket(g),base=words;words+=packet.length;packets.push(packet);
    const extrema=new Float32Array(packet.buffer);
    assert.ok(extrema[8]<=g.reference.global.min&&extrema[9]>=g.reference.global.max,'Packet global must enclose independent source extrema');
    const rects=[[0,0,g.width,g.height],[-50,-50,-10,-10],[g.width+3,g.height+4,g.width+9,g.height+12],
      [-2,0,2,g.height],[-g.width*2-1,0,g.width*2+2,g.height],[0,0,1,1],[g.width-1,g.height-1,g.width,g.height],
      [1,0,2,g.height],[0,1,g.width,2]];
    for(let i=0;i<64;i++){
      const x=Math.floor((random()*3-1)*g.width),y=Math.floor((random()*3-1)*g.height);
      rects.push([x,y,x+1+Math.floor(random()*g.width),y+1+Math.floor(random()*g.height)]);
    }
    for(const rect of rects)for(const budget of [1,4096]){
      const expected=g.reference.query({x0:rect[0],y0:rect[1],x1:rect[2],y1:rect[3]});
      cases.push({name:g.name,base,rect,budget,expected:{min:expected.min,max:expected.max},global:{min:new Float32Array(packet.buffer)[8],max:new Float32Array(packet.buffer)[9]},subnormal:g.name==='subnormal'});
    }
    for(const rect of [[0,0,0,1],[-536870913,0,1,1]])cases.push({name:g.name,base,rect,budget:4096,invalid:true,global:{min:new Float32Array(packet.buffer)[8],max:new Float32Array(packet.buffer)[9]}});
  }
  const packet=new Uint32Array(words);let at=0;for(const v of packets){packet.set(v,at);at+=v.length;}
  const input=new ArrayBuffer(cases.length*32),i32=new Int32Array(input),u32=new Uint32Array(input);
  cases.forEach((c,i)=>{i32.set(c.rect,i*8);u32.set([c.base,c.budget,0,0],i*8+4);});
  return{packet:Buffer.from(packet.buffer),input:Buffer.from(input),cases};
}

export function checkHeightEnvelopeQuery(fixture,actual){
  assert.equal(actual.length,fixture.cases.length*16);let complete=0,fallback=0,invalid=0,subnormal=0,maxVisits=0;
  fixture.cases.forEach((c,i)=>{
    const [lo,hi,done,visits]=[0,4,8,12].map(k=>actual.readFloatLE(i*16+k));
    assert.ok([lo,hi,done,visits].every(Number.isFinite));assert.ok(lo<=hi);assert.ok(done===0||done===1);
    assert.ok(Number.isInteger(visits)&&visits>=0&&visits<=Math.min(c.budget,4096));maxVisits=Math.max(maxVisits,visits);
    if(c.invalid){assert.equal(done,0);assert.equal(visits,0);invalid++;}
    if(done){
      complete++;assert.ok(lo<=c.expected.min&&hi>=c.expected.max,`${c.name} enclosure`);
      if(!c.subnormal)assert.deepEqual([lo,hi],[c.expected.min,c.expected.max],`${c.name} exact reduction`);
    }else{
      fallback++;assert.deepEqual([lo,hi],[c.global.min,c.global.max],`${c.name} fallback must cover whole grid`);
      if(!c.invalid)assert.ok(lo<=c.expected.min&&hi>=c.expected.max,`${c.name} fallback must enclose independent rectangle oracle`);
    }
    if(c.subnormal)subnormal++;
  });
  assert.ok(complete>0&&fallback>0&&invalid>0&&subnormal>0);
  return{queries:fixture.cases.length,complete,fallback,invalid,subnormal,maxVisits,packetBytes:fixture.packet.length};
}
