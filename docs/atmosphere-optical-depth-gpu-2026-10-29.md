# Smooth Solar Optical Depth Candidate

## Scope

REJECTED for demo promotion: real production compilation regressed. Isolated
under tools/candidates, not discovered by ordinary shader loading or admitted
by browser/native graphs, and not deployed. It targets the repeated smooth four-sample solar density integral,
not the terrain/body visibility query. Demo release remains96812632; this
experiment does not establish a startup, image or FPS improvement.

## Implementation And Invariants

- `tools/candidates/atmosphere-optical-depth-wgsl.js` supplies a standalone
  shared WGSL producer and a fail-closed transform of the canonical atmosphere.
 256x64R32Float stores optical metres, not blocked sentinels/transmission.
 Four manual texture loads avoid a float32-filtering feature requirement.
- Radial altitude uses square-root mapping; solar cosine is mapped relative
  to the ideal spherical horizon. Stable rationalized shell/height arithmetic
  avoids subtracting large nearly equal planet-scale floats.
- The original geometry prefix runs once, before table access. Its negative
  blocked result remains exact. Below the ideal spherical horizon, outside the
  shell or with an incompatible certificate, the original smooth integration
  tail runs; the transform does not add a second visibility query.
- Producer uniform16B, certificate32B: radius/effective shell thickness/scale
  height/source sample count plus dimensions/version/ready magic. Producer
  writes storage certificate after its first texel; consumption is only legal
  in a later pass, after the entire producer dispatch. A texel-local write is
  NOT a global barrier. Future RHI must own an immutable texture/certificate
  pair and GPU lifetime; the certificate cannot detect host-swapped resources.
- Proposed consumer group0bindings22/23 are sampled R32Float/uniform, no extra
  sampler/storage slot. This is an experimental ABI, not active platform parity.
- Canonical source identity, exponential-density policy and four-point midpoint
  quadrature are checked before transformation. Future physical-policy changes
  fail closed instead of silently reusing an incompatible table. Renderer
  consumer only admits4samples;128samples is a separate physical diagnostic.

## Executed Evidence

`tests/atmosphere-optical-depth-{wgsl,consumer,fixture,lut}.test.mjs` passed
23tests with the actual existing native Naga validator after the admission and
ordinary-discovery regression additions. Full npm test:2347PASS/27skip/
2374total,0fail,54.555s. Pro-pass assembly also passes; this checks names and
assembly, not GPU execution. No production build or native runtime was run.
The independent Codex validator supplied the consumer/source mutation tests;
one completed bounded Cursor worker supplied the original model/producer.
Coordinator reviewed both and reran the tests; no retries/provider claims.

Existing HTTPS4173 standalone GPU table check passed246552comparisons,
errors[]. `docs/evidence/atmosphere-optical-depth-gpu-2026-10-29/` contains raw
JSON and negative controls. Earth4sample maximum absolute transmission error
0.00132262; Earth128vs16384reference0.000871941; smaller-body4sample0.000406198.
Maximum optical depth591414.94m exceeds finite half-float range. Certificate
parameters/metadata readback agree for all three model updates. These results
measure a smooth table, NOT actual scene visibility or HDR image error.

Omitted producer failed both the initial numeric check and later certificate
check. Stale previous-model producer data failed the initial numeric check.
These deliberate failures are expected negative controls, not a broken game.
The isolated two-pipeline compile61.9ms is NOT production compilation time.

Real transformed-consumer admission passed770queries over10certificate modes:
valid data admitted72of77queries with maximum transmission error0.000344442;
the five remaining cases retained exact blocked/domain fallback results. All
nine missing/stale-key modes used zero lookups and exact reference depths.
Each path issued exactly one controlled geometry query. The omitted-producer
negative control failed the required lookup-admission check. Actual terrain is
not exercised by this fixture. Raw admission-pass.json/admission-omit.json.

The first admission run found normalized float32 vectors producing a dot
product slightly above1at zenith. The candidate now clamps its cosine to[-1,1]
before coordinate admission; the source regression test pins this guard.
This fixes unnecessary fallback in the candidate, not a production bug.

Sequential real production Specular solar compile completed with errors[]:
canonical100385.7ms versus table138690.1ms (+38.2%). Exact source hashes and
full staged modules/layouts are retained in production-compile.json and
production-compile-fixture.json. This comparison precedes the cosine clamp;
do not relabel it as the exact final source hash or rerun it merely because of
that guard. Driver cache was uncontrolled; the observation does NOT establish
a universal regression, but provides no basis for a demo compile-speed claim.
No whole-game build, RHI integration or new live shader job was started.
Both compiler jobs are terminal. Browser returned to clean public GROUND menu.

## Reproduction And Open Gates

```powershell
$env:AIR_WGSL_VALIDATOR='native/target/debug/wgsl-validate.exe'
node --test tests/atmosphere-optical-depth-wgsl.test.mjs tests/atmosphere-optical-depth-consumer.test.mjs tests/atmosphere-optical-depth-fixture.test.mjs tests/atmosphere-optical-depth-lut.test.mjs
node tools/atmosphere-optical-depth-fixture.mjs --stage
node tools/stage-optical-depth-compile.mjs
```

Use the existing server/tab, no new renderer alongside a live compiler.
`/tests/atmosphere-optical-depth-gpu.html` checks the standalone table;
`/tests/atmosphere-optical-depth-admission-gpu.html` checks the real transformed
consumer/canonical shell and fallback with controlled geometry;
`/tests/atmosphere-optical-depth-compile.html` serially compiles actual worktree
clear dry-world Specular solar modules with full relief and fallback. Source
hashes/layouts are recorded; driver cache is uncontrolled. Worktree includes a
previous any-hit candidate, so this is not exact public968source attribution.

Numerical admission and the production compile comparison are terminal, not
pending. The negative demo decision is CLOSED: do not repeat this pair or
spend demo time on host integration. RHI residency/native scheduling, arbitrary
reflected/refracted origins, dusk/night/orbital/cloud/terrain images, total GPU
cost and ordinary/public startup were not accepted. No default enablement or
replacement of the accepted release follows from table/Naga results.
