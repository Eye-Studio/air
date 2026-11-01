# Bundled Solar Acceptance Controls

## Method

Private loopback QA combines bounded HDR failure coordinates, deterministic
camera poses, dynamic witness coordinates and the existing 240-submission GPU
burst. This is acceptance infrastructure for the pending parent-grazing trial,
not a new renderer optimization or a public performance fix.

Use the private staged document with `qa=planet-shadows&framePerf=1&gpuPassPerf=1`
and `solarSkyCompare=1&solarSkyVariant=parent-grazing&solarSkyWitness=346,202`
plus `solarSkyCost=1&gpuBurst=1&gpuBurstStart=manual`.

- `engine/render/hdr-pair-error.mjs` retains the unchanged component policy,
  counts all unique failing pixels and enumerates the first sixteen row-major
  pixel records with both RGB values and failed channel indices. Truncation is
  explicit; three failed components must not be assumed to mean one pixel.
- `rhi/webgpu-pro-pipelines.js` defaults to the canonical map. A ready-bank
  cached proxy replaces only Solar; other pipeline lookups remain live. A bank
  without the requested candidate reports canonical fallback, not candidate.
- `rhi/webgpu.js` gates selection on explicit local cost QA, resets per-eye
  histories on actual pipeline changes and rejects non-mono cost frames.
- `env/browser/app.js` reuses the existing fence-bounded burst, rejects captures
  or shader preparation during timing and checks selected inputs again after
  the final submission. QA camera changes work even with simulation dt frozen.
- `env/browser/solar-sky-comparison-qa.mjs` exposes actual selection, disables
  conflicting actions during bursts and can request another pixel without a
  page reload. Reset restores the geographic starting pose when supplied.

## Limits

`selectionStable` covers pipeline/bank/source, dimensions/target generation,
current uniform values except temporal weight and AA cycle, and terrain/relief
publication revision. It does NOT certify rigid/character/light buffers, texture
publication or GPU refits. Status explicitly returns `workloadCertified:false`
and names the untracked inputs. This is not whole-workload acceptance, bytewise
uniform equality, matched AA histories, foreground FPS or a native runtime test.
Use a separately verified frozen-resource fixture before accepting cost results.

No changes to public selection, raw HDR thresholds, ray step cap or terrain
detail policy. The known FOV25 whole-image quality rejection remains open.

## Verification

Independent Codex review identified the missing resource generations and the
last-eye snapshot issue; the implementation now discloses the former and rejects
stereo cost QA. A final-frame mutation test prevents a stale stability result.
Targeted transaction tests execute upload/prepare/commit/rollback/rebase/failure
and prove default diagnostics remain off. Assembly passed; native offline check
passed in 8.00s with 52 existing warnings. These do not execute GPU pipelines.

Initial full suite: 2925 passed, 26 skipped, 3 failed. Two extracted host fixtures
lacked the new QA dependencies and were repaired. The third was a point-relief
readiness failure under full-suite load; isolated real-Jolt rerun passed both
scenarios (360 contact steps each), without changing the test or implementation.
Final full suite passed: 2956 tests, 2930 passed, 26 skipped, zero failures,
57.640s. Moving the mono-only guard into the cost selection block also preserves
the existing independently extracted beginFrame topology/lifecycle tests.
Build/runtime evidence remains separate; no browser or public acceptance is
claimed by this source checkpoint.

## Actual Browser Observation

Clean source a3ef3a2fee3582a3f3bb3289fc35744007f27b61 built in 117.9s;
app4f11a226a0/charactere488d4166d/stylesbe87. Private staged HTML SHA256
8d07bdf19c7dd792cc5ca5873de412c3e6ff6c5b30c76f2d7d1786d763dc7132.
Ordinary/public documents remain unchanged. Same Chrome3/tab1570325110,
788x559, full/clear source35/12, actual parent-grazing variant. QA intentionally
awaits complete reflections; Glass Solar took 99.672s, not a quick-start claim.

FOV25 serial239: FAIL exactly three components at ONE unique pixel346,202,
samplesTruncated=false. RGB baseline [.3642578125,.31591796875,.3505859375],
candidate [.2388916015625,.1864013671875,.24365234375]. This establishes that
all enumerated errors in this capture coincide with the previously retained
problem ray; the raw HDR status remains FAIL. After actual QA move right5m,
serial293 FOV25: all1321476 RGB components bit-exact (zero error). Discrete
poses are not continuous motion acceptance. JSON evidence retained alongside
this receipt; new witness packets were not downloaded or geometry-replayed.

One canonical240-frame burst completed: medianGPU23.200ms, but selectionStable
FALSE, geometry revision325->565, current uniform contract identical. No paired
candidate burst was run: this control is not an accepted fixed-workload timing
baseline. Revision currently conservatively counts terrain writes, so unchanged
bytes may cause false invalidation; next inspect the actual per-frame uploader
and track meaningful content rather than disabling the guard. Missing buffer/
texture generations remain a separate limit. Do not claim FPS or speedup.

Actual page exposed a fieldset min-content sizing defect: long timing JSON
expanded the panel and obscured its buttons. Keyboard activation worked. A
follow-up adds min-inline-size:0 plus wrapped timing status, with three focused
tests passing. This CSS follow-up is NOT included in the a3ef browser bundle;
it needs the next built runtime, not an immediate expensive reload.

Retired through Menu after resetting camera/FOV70; Solar panel removed and
console errors empty. No compiler/build/test/worker remains live. Default/public
quality, cost and startup gates are still open. Next adjudicate the enumerated
pixel against retained independent geometry and cover additional moving views;
do not repeat old whole-FOV captures or the rejected cost control unchanged.
