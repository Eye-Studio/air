const SHA256 = /^[0-9a-f]{64}$/;
const MAX_VERTICES = 1_048_576;
const MAX_DECODED_BYTES = 256 * 1024 * 1024;
const reject = message => { throw new Error(`Invalid raster vertex diagnosis: ${message}`); };

function decodeBase64(text, size) {
  const padding = (3 - size % 3) % 3;
  if (typeof text !== 'string' || text.length !== Math.ceil(size / 3) * 4
    || (padding && !text.endsWith('='.repeat(padding)))
    || /[^A-Za-z0-9+/]/.test(text.slice(0, text.length - padding))) reject('base64 length/encoding');
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  if ((padding === 2 && (alphabet.indexOf(text.at(-3)) & 15))
    || (padding === 1 && (alphabet.indexOf(text.at(-2)) & 3))) reject('base64 padding bits');
  const binary = atob(text);
  if (binary.length !== size) reject('vertex bank byte length');
  return Uint8Array.from(binary, c => c.charCodeAt(0));
}

function compareStream(view, byteOffset, cpu, vertices) {
  if (!(Array.isArray(cpu) || cpu instanceof Float32Array) || cpu.length !== vertices * 3) reject('original CPU array shape');
  const word = new DataView(new ArrayBuffer(4));
  let maxL2 = 0, wordMismatches = 0, vertexMismatches = 0;
  for (let i = 0; i < vertices; i++) {
    let squared = 0, mismatched = false;
    for (let k = 0; k < 3; k++) {
      const index = i * 3 + k, offset = byteOffset + index * 4;
      const original = cpu[index], actual = view.getFloat32(offset, true);
      if (!Number.isFinite(actual)) reject('nonfinite GPU vertex');
      if (!Number.isFinite(original) || !Object.is(Math.fround(original), original)) reject('original CPU value must be finite f32');
      const delta = actual - original;
      squared += delta * delta;
      word.setFloat32(0, original, true);
      if (word.getUint32(0, true) !== view.getUint32(offset, true)) {
        wordMismatches++;
        mismatched = true;
      }
    }
    maxL2 = Math.max(maxL2, Math.sqrt(squared));
    vertexMismatches += Number(mismatched);
  }
  return { maxL2, wordMismatches, vertexMismatches };
}

/** Diagnose the actual raster owner's readback against the original CPU bake, not a repacked pose. */
export async function analyzeRasterVertexPrecision(report, decodedFixture, expectedInputSha256) {
  if (typeof expectedInputSha256 !== 'string' || !SHA256.test(expectedInputSha256)
    || report?.inputSha256 !== expectedInputSha256) reject('input hash binding');
  const vertices = decodedFixture?.mesh?.vertexCount, cases = decodedFixture?.cases;
  if (!Number.isSafeInteger(vertices) || vertices < 1 || vertices > MAX_VERTICES || report.vertices !== vertices
    || !Array.isArray(cases) || cases.length < 1 || cases.length > 64
    || cases.some(entry => typeof entry?.name !== 'string' || !entry.name.length)
    || new Set(cases.map(entry => entry.name)).size !== cases.length) reject('fixture schema');
  if (!Array.isArray(report.rows) || !report.vertexBanks || typeof report.vertexBanks !== 'object') reject('report schema');
  const positives = report.rows.filter(row => row && !row.control && row.outputs !== undefined);
  if (positives.length !== cases.length * 2 || positives.some(row =>
    !['mono', 'stereo'].includes(row.layout) || !cases.some(entry => entry.name === row.name)
    || row.status !== 0 || !Array.isArray(row.outputs) || row.outputs.length !== 3)) reject('positive row inventory/status');
  const cache = new Map(), facts = [];
  let decodedBytes = 0;
  for (const entry of cases) {
    const rows = ['mono', 'stereo'].map(layout => {
      const matches = positives.filter(row => row.layout === layout && row.name === entry.name);
      if (matches.length !== 1) reject('unique mono/stereo case required');
      return matches[0];
    });
    const key = rows[0].vertexKey;
    if (typeof key !== 'string' || !SHA256.test(key) || rows[1].vertexKey !== key) reject('mono/stereo shared vertexKey');
    let view = cache.get(key);
    if (!view) {
      const bank = Object.hasOwn(report.vertexBanks, key) ? report.vertexBanks[key] : null;
      if (!bank || bank.sha256 !== key || bank.vertices !== vertices) reject('vertex bank metadata/hash');
      const size = vertices * 3 * 4 * 2;
      decodedBytes += size;
      if (decodedBytes > MAX_DECODED_BYTES) reject('decoded byte budget');
      const bytes = decodeBase64(bank.base64, size);
      const digest = Array.from(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes)),
        value => value.toString(16).padStart(2, '0')).join('');
      if (digest !== key) reject('vertex bank digest mismatch');
      view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      cache.set(key, view);
    }
    facts.push({ name: entry.name, vertexKey: key, vertices,
      positions: compareStream(view, 0, entry.positions, vertices),
      normals: compareStream(view, vertices * 3 * 4, entry.normals, vertices) });
  }
  return { inputSha256: expectedInputSha256, reference: 'original CPU fixture arrays', cases: facts,
    rasterAcceptance: false, worldAcceptance: false, defaultAcceptance: false };
}

/** Byte equality isolates downstream streams only; it does not establish canonical CPU equivalence. */
export async function analyzeSharedRasterStreams(report, expectedInputSha256) {
  if (typeof expectedInputSha256 !== 'string' || !SHA256.test(expectedInputSha256)
    || report?.inputSha256 !== expectedInputSha256) reject('input hash binding');
  const vertices = report.vertices;
  if (report.width !== 128 || report.height !== 128 || !Number.isSafeInteger(vertices)
    || vertices < 1 || vertices > MAX_VERTICES || !Array.isArray(report.rows)
    || !report.vertexBanks || typeof report.vertexBanks !== 'object') reject('shared raster report schema');
  const names = ['idle', 'run', 'run-turn', 'jump'];
  const positives = report.rows.filter(row => row && !row.control && row.outputs !== undefined);
  if (positives.length !== 8 || positives.some(row => !names.includes(row.name)
    || !['mono', 'stereo'].includes(row.layout) || row.status !== 0
    || !Array.isArray(row.outputs) || row.outputs.length !== 3)) reject('shared raster positive inventory/status');
  const sha = async bytes => Array.from(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes)),
    value => value.toString(16).padStart(2, '0')).join('');
  let decodedBytes = 0;
  const verifiedVertices = new Set(), caseKeys = new Map(), facts = [];
  function decode(text, size) {
    decodedBytes += size;
    if (decodedBytes > MAX_DECODED_BYTES) reject('decoded byte budget');
    return decodeBase64(text, size);
  }
  async function mrt(banks) {
    if (!Array.isArray(banks) || banks.length !== 3) reject('three shared raster MRT banks required');
    const decoded = [];
    for (let i = 0; i < 3; i++) {
      const bank = banks[i], format = i === 1 ? 'rgba32float' : 'rgba16float';
      if (!bank || bank.format !== format || typeof bank.sha256 !== 'string' || !SHA256.test(bank.sha256)) reject('MRT format/hash');
      const bytes = decode(bank.base64, 128 * 128 * (i === 1 ? 16 : 8));
      if (await sha(bytes) !== bank.sha256) reject('MRT digest mismatch');
      decoded.push({ format, bytes, sha256: bank.sha256 });
    }
    return decoded;
  }
  for (const layout of ['mono', 'stereo']) for (const name of names) {
    const matches = positives.filter(row => row.layout === layout && row.name === name);
    if (matches.length !== 1) reject('unique shared raster mono/stereo case required');
    const row = matches[0], key = row.vertexKey;
    if (typeof key !== 'string' || !SHA256.test(key) || row.sharedStreamInputKey !== key
      || (caseKeys.has(name) && caseKeys.get(name) !== key)) reject('shared stream vertex key identity');
    caseKeys.set(name, key);
    if (!verifiedVertices.has(key)) {
      const bank = Object.hasOwn(report.vertexBanks, key) ? report.vertexBanks[key] : null;
      if (!bank || bank.sha256 !== key || bank.vertices !== vertices) reject('vertex bank metadata/hash');
      const bytes = decode(bank.base64, vertices * 3 * 4 * 2);
      if (await sha(bytes) !== key) reject('vertex bank digest mismatch');
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      for (let i = 0; i < bytes.length; i += 4) if (!Number.isFinite(view.getFloat32(i, true))) reject('nonfinite GPU vertex');
      verifiedVertices.add(key);
    }
    // outputs[1] is the actual GPU arm, not the canonical CPU arm or its fallback.
    const gpu = await mrt(row.outputs[1]), sharedCpu = await mrt(row.sharedStreamCpuOutputs);
    const banks = gpu.map((bank, i) => ({ format: bank.format, gpuSha256: bank.sha256,
      sharedCpuSha256: sharedCpu[i].sha256, exact: bank.bytes.every((value, j) => value === sharedCpu[i].bytes[j]) }));
    facts.push({ layout, name, vertexKey: key, banks, exact: banks.every(bank => bank.exact) });
  }
  return { inputSha256: expectedInputSha256, cases: facts, sharedStreamsExact: facts.every(row => row.exact),
    scope: 'Shared-current-stream raster dataflow isolation only; runner input substitution is not independently proven',
    canonicalCpuEquivalence: false, rasterAcceptance: false, defaultAccepted: false, worldAccepted: false, performanceAccepted: false };
}
