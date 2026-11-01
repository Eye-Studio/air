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
