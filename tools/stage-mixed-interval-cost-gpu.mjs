import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
const [numericDirectory, destination, ...extra] = process.argv.slice(2);
if (!numericDirectory || !destination || extra.length) throw Error('Expected accepted numeric fixture directory and new cost fixture directory');
const source = resolve(numericDirectory), out = resolve(destination), sha = b => createHash('sha256').update(b).digest('hex');
const fixtureBytes = await readFile(join(source, 'fixture.json'));
const fixture = JSON.parse(fixtureBytes), receipt = JSON.parse(await readFile(join(source, 'receipt.json')));
const reportBytes = await readFile(join(source, 'report.json')), report = JSON.parse(reportBytes);
if (sha(fixtureBytes) !== receipt.fixtureSHA256 || sha(fixture.code) !== receipt.codeSHA256
  || receipt.rays !== 5052 || report.status !== 'PASS' || report.errors.length || report.completionRecords !== 5052
  || report.words?.length !== 5052 * 12) throw Error('Complete numeric gate required');
const values = new Float32Array(Uint32Array.from(report.words).buffer);
for (let i = 0; i < 5052; i++) {
  if (report.words[i * 12] !== report.words[i * 12 + 4] || values[i * 12 + 9] !== 0
    || [3, 7, 11].some(k => values[i * 12 + k] !== 1234)) throw Error('Strict paired roots/repair gate failed');
}
const context = { window: {} }; vm.createContext(context);
vm.runInContext(await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8'), context);
let uninstrumented = fixture.code;
for (const counter of ['capturedReliefQueries++;', 'mixedIntervalAttempts++;', 'mixedIntervalSkips++;',
  'mixedIntervalSkips--;', 'mixedIntervalRepairs++;']) {
  if (uninstrumented.split(counter).length !== 2) throw Error('Counter-strip policy drift: ' + counter);
  uninstrumented = uninstrumented.replace(counter, '');
}
function code(root) {
  const entry = `
@compute @workgroup_size(32) fn mixedCostMain(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=arrayLength(&capturedReliefRays)){return;}
 // Same immutable resource-presence guard on both arms retains identical
 // auto-layout bindings. This extra baseline guard is disclosed in receipt.
 if(arrayLength(&heightAncestorRanges)==0u||arrayLength(&heightAncestorLevels)<2u){return;}
 let ray=capturedReliefRays[id.x];
 let root=${root}(ray.origin.xyz,ray.direction.xyz,0.01,1e12);
 capturedReliefResults[id.x]=vec4f(root,0.0,0.0,1234.0);
}`;
  return context.window.EngineWgslModuleSelector.selectStageModuleSource(uninstrumented + entry, 'mixedCostMain');
}
const baseline = code('intersectGlobalReliefDistance'), candidate = code('mixedIntervalDistance');
const inputs = {};
for (const [name, expected] of Object.entries(receipt.inputSHA256)) {
  if (!/^[a-z]+$/.test(name)) throw Error('Local numeric input identifier');
  const bytes = await readFile(join(source, name + '.bin'));
  if (sha(bytes) !== expected) throw Error('Numeric/cost input drift');
  inputs[name] = bytes;
}
const cost = { ...fixture, entryPoint: 'mixedCostMain', code: baseline, comparisonCode: candidate,
  buffers: fixture.buffers.map(b => b.id === 'output' ? { ...b, size: 5052 * 16 } : b),
  outputBytes: 5052 * 16, completion: { strideWords: 4, offsetWords: 3, value: 1150959616 } };
await mkdir(out);
for (const [name, bytes] of Object.entries(inputs)) await writeFile(join(out, name + '.bin'), bytes, { flag: 'wx' });
const costBytes = JSON.stringify(cost);
await writeFile(join(out, 'fixture.json'), costBytes, { flag: 'wx' });
const result = { schema: 1, scope: 'Uninstrumented current composed-root versus mixed-interval component AB/BA. Not full scene transport or FPS; matched resource-presence guard adds baseline overhead.',
  numericReportSHA256: sha(reportBytes), numericFixtureSHA256: sha(fixtureBytes), fixtureSHA256: sha(costBytes),
  baselineCodeSHA256: sha(baseline), candidateCodeSHA256: sha(candidate),
  baselineBytes: Buffer.byteLength(baseline), candidateBytes: Buffer.byteLength(candidate), inputSHA256: receipt.inputSHA256 };
await writeFile(join(out, 'receipt.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify(result));
