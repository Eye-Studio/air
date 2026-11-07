import test from 'node:test';
import assert from 'node:assert/strict';
import { DOF_PREFILTER_FRAME_BYTES, packDofPrefilterFrame } from '../engine/render/dof-prefilter-frame.mjs';

const frame = () => ({ sourceSize:[258,81], targetSize:[130,41], inputRect:[129,0,129,81], outputRect:[65,0,65,41],
  apertureDiameter:0.4,focusDistance:2,fovScale:Math.tan(Math.PI/6),renderHeight:81 });

test('DOF frame has exact 48-byte unsigned rectangles and float optics', () => {
  const input = frame(), bytes = packDofPrefilterFrame(input);
  assert.equal(bytes.length, DOF_PREFILTER_FRAME_BYTES);
  assert.deepEqual(Array.from(new Uint32Array(bytes.buffer,0,8)), [...input.inputRect,...input.outputRect]);
  assert.deepEqual(Array.from(new Float32Array(bytes.buffer,32,4)),
    [input.apertureDiameter,input.focusDistance,input.fovScale,input.renderHeight].map(Math.fround));
  input.inputRect[0]=0; input.outputRect[0]=0;
  assert.equal(new Uint32Array(bytes.buffer)[0],129,'Packet must not alias mutable view authoring');
});

test('odd stereo widths and a one-pixel view use independent ceil-half extents', () => {
  const value = frame(); value.inputRect=[0,0,129,81]; value.outputRect=[0,0,65,41];
  assert.equal(packDofPrefilterFrame(value).length,48);
  assert.equal(packDofPrefilterFrame({ ...value,sourceSize:[1,1],targetSize:[1,1],inputRect:[0,0,1,1],outputRect:[0,0,1,1],renderHeight:1 }).length,48);
});

test('bad dimensions, bounds, half-size and nonfinite optics fail before upload', () => {
  for (const changed of [{ sourceSize:[0,81] },{ inputRect:[129,0,130,81] },{ inputRect:[0,-1,129,81] },
    { inputRect:[0,0,1.5,81] },{ outputRect:[65,0,64,41] },{ outputRect:[66,0,65,41] },
    { focusDistance:0 },{ apertureDiameter:-1 },{ fovScale:0 },{ renderHeight:80 },
    { focusDistance:Infinity },{ apertureDiameter:NaN },{ fovScale:1e100 }]) {
    assert.throws(() => packDofPrefilterFrame({ ...frame(), ...changed }),RangeError);
  }
  assert.equal(packDofPrefilterFrame({ ...frame(),apertureDiameter:0 }).length,48);
});
