import test from 'node:test';
import assert from 'node:assert/strict';
import {solarSourcePacket} from './helpers/solar-source-packet.mjs';

test('disabled source has zero GPU power but retains authored intensity and atmosphere',()=>{
  for(const enableSun of [0,.5,false])for(const intensity of [0,5,36,120]) {
    const {frame,uniformData:packet}=solarSourcePacket({enableSun,sunIntensity:intensity});
    assert.equal(packet[43],0);assert.equal(frame.sunIntensity,intensity);
    assert.equal(packet[44],Number(enableSun));
    assert.deepEqual(Array.from(packet.slice(45,49)),[Math.fround(.00465),1,1,1]);
  }
});

test('enabled packet is byte-identical to the previous writer at every word',()=>{
  for(const enableSun of [1,true,.5001])for(const sunIntensity of [0,5,36,120]) {
    const frame={enableSun,sunIntensity};
    assert.deepEqual(solarSourcePacket(frame).uniformData,
      solarSourcePacket(frame,{legacy:true}).uniformData);
  }
});

test('turning a source off changes only packed power and enable, and is reversible',()=>{
  const authored=Object.freeze({sunIntensity:23.75});
  const on=solarSourcePacket({...authored,enableSun:1}).uniformData;
  const off=solarSourcePacket({...authored,enableSun:0}).uniformData;
  assert.deepEqual([...on.keys()].filter(i=>!Object.is(on[i],off[i])),[43,44]);
  off[43]=on[43];off[44]=on[44];assert.deepEqual(off,on);
  assert.deepEqual(solarSourcePacket({...authored,enableSun:1}).uniformData,on);
  assert.equal(authored.sunIntensity,23.75);
});
