import assert from 'node:assert/strict';

export function decodeRegionalProfileTicks(bytes, stages) {
  assert.ok(Buffer.isBuffer(bytes) && Array.isArray(stages));
  assert.equal(bytes.length, (2 + stages.length * 2) * 8);
  const begin = bytes.readBigUInt64LE(0), end = bytes.readBigUInt64LE(8);
  assert.ok(end > begin, 'Positive outer timestamp interval required');
  const ms = (a, b) => Number(b - a) / 1e6;
  return { totalMs: ms(begin, end), stages: stages.map((stage, i) => {
    assert.equal(stage.begin, 2 + i * 2); assert.equal(stage.end, 3 + i * 2);
    assert.ok(typeof stage.name === 'string' && stage.name.length > 0);
    const a = bytes.readBigUInt64LE(stage.begin * 8), b = bytes.readBigUInt64LE(stage.end * 8);
    // Quantization can collapse a tiny pass, but never invert it or escape the
    // encompassing command sequence. Pass durations need not sum to total.
    assert.ok(begin <= a && a <= b && b <= end, 'Nested chronological stage timestamps required');
    return { ...stage, ms: ms(a, b) };
  }) };
}

export async function summarizeRegionalProfile(rows, readTicks, { samples = 20, warmup = 4, prefix = 'profile' } = {}) {
  assert.ok(Number.isSafeInteger(samples) && samples > 1 && Number.isSafeInteger(warmup) && warmup >= 0 && warmup < samples);
  assert.ok(['profile', 'queued-profile'].includes(prefix));
  assert.ok(Array.isArray(rows)); assert.equal(rows.length, samples * 4);
  const coarse = ['primary', 'direct-tiled-light-transport', 'specular-tiled-light-transport', 'atmosphere'];
  const leaves = ['primary', 'direct-tiled-light-transport', ...['Prepare', 'Expand', 'Lighting', 'SolarLighting', 'Compose']
    .map(id => 'specular-stage-specular' + id), 'atmosphere'];
  const seen = new Set(); let names, passCount;
  for (const row of rows) {
    assert.ok(['resident', 'relief-only'].includes(row.terrain));
    assert.ok(Number.isInteger(row.sample) && row.sample >= 0 && row.sample < samples);
    assert.equal(typeof row.profile, 'boolean'); assert.equal(row.warmup, row.sample < warmup);
    const file = `${prefix}-${row.terrain}-${row.sample}-${row.profile ? 'stages' : 'grouped'}.bin`;
    assert.equal(row.file, file); assert.ok(!seen.has(file), 'Duplicate profiling sample'); seen.add(file);
    const rawStages = row.stages.map(({ ms, ...stage }) => stage);
    assert.deepEqual(decodeRegionalProfileTicks(await readTicks(file), rawStages), { totalMs: row.totalMs, stages: row.stages });
    if (row.profile) {
      const actual = row.stages.map(s => s.name);
      const middle = actual.slice(2, -1), pattern = leaves.slice(2, -1);
      const tiledLeaves = actual[0] === 'primary' && actual[1] === coarse[1] && actual.at(-1) === 'atmosphere'
        && middle.length > 0 && middle.length % 5 === 0 && middle.length <= 60
        && middle.every((name, i) => name === pattern[i % 5]);
      assert.ok(JSON.stringify(actual) === JSON.stringify(coarse) || tiledLeaves);
      const unique = [...new Set(actual)];
      if (names) { assert.deepEqual(unique, names); assert.equal(actual.length, passCount); }
      else { names = unique; passCount = actual.length; }
    } else assert.deepEqual(row.stages, []);
  }
  const median = a => { a.sort((a, b) => a - b); return (a[(a.length - 1) >> 1] + a[a.length >> 1]) / 2; };
  return { scope: prefix === 'profile' ? 'Paced controlled GPU sequence; not sustained ordinary-game FPS'
    : 'Queued frozen GPU sequence; not animated ordinary-game FPS',
    kind: names.length === 4 ? 'grouped-passes' : 'specular-leaves',
    ...(passCount > names.length ? { profiledPassCount: passCount } : {}),
    rows: ['resident', 'relief-only'].map(terrain => {
      const retained = rows.filter(r => r.terrain === terrain && !r.warmup);
      const grouped = retained.filter(r => !r.profile), profiled = retained.filter(r => r.profile);
      assert.equal(grouped.length, samples - warmup); assert.equal(profiled.length, samples - warmup);
      const groupedMedianMs = median(grouped.map(r => r.totalMs));
      const profiledMedianMs = median(profiled.map(r => r.totalMs));
      const distribution = values => {
        const sorted = values.map(r => r.totalMs).sort((a, b) => a - b);
        const half = Math.floor(values.length / 2);
        return { minMs: sorted[0], p90Ms: sorted[Math.ceil(sorted.length * .9) - 1], maxMs: sorted.at(-1),
          firstHalfMedianMs: median(values.slice(0, half).map(r => r.totalMs)),
          lastHalfMedianMs: median(values.slice(half).map(r => r.totalMs)) };
      };
      return { terrain, samplesPerMode: samples - warmup, groupedMedianMs, profiledMedianMs,
        ...(prefix === 'queued-profile' ? { groupedDistribution: distribution(grouped), profiledDistribution: distribution(profiled) } : {}),
        observerRatio: profiledMedianMs / groupedMedianMs,
        stages: names.map(name => ({ name, medianMs: median(profiled.map(r => r.stages
          .filter(s => s.name === name).reduce((sum, s) => sum + s.ms, 0))) })) };
    }) };
}
