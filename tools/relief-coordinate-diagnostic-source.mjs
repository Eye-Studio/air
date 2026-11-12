import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {reliefActorDiagnosticShader} from './relief-actor-diagnostic-source.mjs';
const mark=text=>'/* COORDINATE_DIAG_BEGIN */'+text+'/* COORDINATE_DIAG_END */';
const sha=text=>createHash('sha256').update(text).digest('hex');
function once(s,a,b){assert.equal(s.split(a).length,2,'Coordinate diagnostic anchor drift');return s.replace(a,b);}

/** Tagged diagnostic data only, never a field enclosure or visibility result. */
export function reliefCoordinateDiagnosticShader(canonical,selector,{latitudeInputs=false}={}){
  assert.equal(typeof latitudeInputs,'boolean','Latitude-inputs option must be boolean');
  const window={};vm.runInNewContext(selector,{window});const api=window.EngineWgslModuleSelector;
  let source=reliefActorDiagnosticShader(canonical,selector);
  assert.doesNotMatch(api.maskStageComments(source),/\bairCoordinateDiag\w*/);
  const coordinate=api.functionRange(source,'airPointCoordinateBounds');
  assert.equal(sha(coordinate.text),'f83b0a5259e47b2a972357400fcbc13a46b78bc2cb507c01e7121c7aea94dc45','Coordinate function drift');
  let text=coordinate.text;
  text=once(text,')->AirPointCoordinateBounds {',')->AirPointCoordinateBounds {'+mark(`
  airCoordinateDiagReason=0u;
  for(var diagnosticIndex=0u;diagnosticIndex<6u;diagnosticIndex++){airCoordinateDiagValues[diagnosticIndex]=vec2f(1.0,-1.0);}
`));
  // The full-function pin authenticates the three original return sites.
  assert.equal(text.split('return bad;').length,4);
  let reason=0;text=text.replaceAll('return bad;',()=>mark('airCoordinateDiagReason='+ ++reason+'u;')+'return bad;');
  for(const [index,name]of ['h','correction','longitude','latitude','cx','cy'].entries()){
    if(latitudeInputs&&index>=4)continue;
    const expression=new RegExp('let '+name+'=[^;]+;','g');const matches=[...text.matchAll(expression)];
    assert.equal(matches.length,1,'Unique captured coordinate declaration required');
    text=once(text,matches[0][0],matches[0][0]+mark('airCoordinateDiagValues['+index+'u]='+name+';'));
  }
  if(latitudeInputs)text=once(text,'let latitude=airIvPointAtan(',mark(`
    airCoordinateDiagValues[4u]=airIvSub(y,airIvMul(s,correction));
    airCoordinateDiagValues[5u]=airIvAdd(z,airIvMul(c,correction));
    `)+'let latitude=airIvPointAtan(');
  source=source.slice(0,coordinate.start)+text+source.slice(coordinate.end);
  const entry=api.functionRange(source,'qaReliefFieldMain');
  assert.equal(sha(entry.text),'0d3b9a759a54d26477513cc2d7b99d0428ee9f7764173c4cb40beab86d3ae249','Actor diagnostic entry drift');
  const start=entry.text.indexOf('  outputs[gid.x].bound='),end=entry.text.lastIndexOf(';');
  assert.ok(start>=0&&end>start);
  const replacement=`  outputs[gid.x].bound=AirReliefFieldBounds(airCoordinateDiagValues[0],airCoordinateDiagValues[1],
    airCoordinateDiagValues[2],airCoordinateDiagValues[3],airCoordinateDiagValues[4],airCoordinateDiagValues[5],
    coordinate.x,coordinate.y,vec4u(0x434f4f52u,airCoordinateDiagReason,0u,0u));`;
  source=source.slice(0,entry.start)+entry.text.slice(0,start)+replacement+entry.text.slice(end+1)+source.slice(entry.end);
  source+='\nvar<private> airCoordinateDiagReason:u32;\nvar<private> airCoordinateDiagValues:array<vec2f,6>;\n';
  return api.selectStageModuleSource(source,'qaReliefFieldMain');
}

export function checkCoordinateDiagnostic(bytes,count,{latitudeInputs=false}={}){
  assert.equal(typeof latitudeInputs,'boolean','Latitude-inputs option must be boolean');
  assert.ok(Buffer.isBuffer(bytes));assert.ok(Number.isInteger(count)&&count>0&&count<=65536);assert.equal(bytes.length,count*240);
  const names=['h','correction','longitude','latitude',...(latitudeInputs?['latitudeNumerator','latitudeDenominator']:['cx','cy']),'coordinateX','coordinateY'];
  const result={rows:count,reasons:{0:0,1:0,2:0,3:0},
    invalid:Object.fromEntries(names.map(n=>[n,0])),crossZero:Object.fromEntries(names.map(n=>[n,0]))};
  for(let row=0;row<count;row++){
    const at=row*240,reason=bytes.readUInt32LE(at+68);
    assert.equal(bytes.readUInt32LE(at+64),0x434f4f52);assert.ok(reason<=3);
    assert.deepEqual([72,76].map(k=>bytes.readUInt32LE(at+k)),[0,0]);result.reasons[reason]++;
    for(let k=80;k<240;k+=4)assert.equal(bytes.readUInt32LE(at+k),0x7fc00000,'Diagnostic tail poison');
    const valid=[];
    for(const [i,name]of names.entries()){
      const lo=bytes.readFloatLE(at+i*8),hi=bytes.readFloatLE(at+i*8+4);
      assert.ok(Number.isFinite(lo)&&Number.isFinite(hi),'Diagnostic endpoints must be finite');
      const ok=lo<=hi;valid.push(ok);
      if(!ok){assert.deepEqual([lo,hi],[1,-1]);result.invalid[name]++;}
      else if(lo<=0&&hi>=0)result.crossZero[name]++;
    }
    if(reason===0)assert.ok(valid[6]&&valid[7],'Success needs valid final coordinates');
    else assert.ok(!valid[6]&&!valid[7],'Failed coordinate returns invalid pair');
    if(reason===1)for(let i=0;i<6;i++)assert.equal(valid[i],false,'Unexecuted capture must be invalid');
    if(reason===2)for(let i=1;i<6;i++)assert.equal(valid[i],false,'Post-h captures must be invalid');
  }
  return result;
}
