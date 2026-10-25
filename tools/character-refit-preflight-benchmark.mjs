import { createCharacterShadowBvh } from '../engine/character/shadow-bvh.mjs';
import { createCharacterShadowGpuPlan, validateCharacterShadowGpuDispatch,
  validateCharacterShadowGpuRefitDispatch } from '../engine/character/shadow-gpu-plan.mjs';
import { validateCharacterShadowGpuFiniteTransform } from '../engine/character/shadow-gpu-input.mjs';

const vertexCount = 65691;
const positions = Float32Array.from({ length: vertexCount * 3 }, (_, i) => Math.sin(i * .01));
const indices = new Uint32Array([0,1,2]);
const packet = createCharacterShadowBvh(positions, indices);
const plan = createCharacterShadowGpuPlan(packet, indices, vertexCount);
const pose = new Float32Array(vertexCount * 5);
pose.set(positions);
pose.fill(.5, positions.length);
const model = new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,128.25,3.5,-256.75,1]);
const input = { pose, model, outputBaseFloats: 0, outputFloatCapacity: packet.data.length };
const original = () => {
  validateCharacterShadowGpuDispatch(plan, input);
  return validateCharacterShadowGpuFiniteTransform(pose, model, vertexCount);
};
const fused = () => validateCharacterShadowGpuRefitDispatch(plan, input);
const times = { original: [], fused: [] };
for (let i = -80; i < 240; i++) {
  pose[(i + 80) % positions.length] = (i + 80) * .0001;
  model[12] = 128.25 + (i + 80) * .01;
  for (const name of i % 2 ? ['fused','original'] : ['original','fused']) {
    const start = performance.now();
    if (!(name === 'original' ? original() : fused())) throw Error('Preflight rejected valid input');
    if (i >= 0) times[name].push(performance.now() - start);
  }
}
const stats = values => { values.sort((a,b) => a-b); return { medianMs: values[120], p95Ms: values[228] }; };
console.log(JSON.stringify({ scope: 'Node preflight only; synthetic authored-sized pose, not skinning/refit or game FPS',
  vertexCount, iterations: 240, original: stats(times.original), fused: stats(times.fused) }, null, 2));
