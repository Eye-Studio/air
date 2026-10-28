# Dry Glass indexed-base candidate

## Method

`compactOpaqueGlassTransport` in
`shaders/webgpu/ray-glass-transport-builder.js` now reads dry Expand legCount
and the selected leg from storage instead of first copying the528-byte base.
Local and solar lighting read only legCount; their existing leaf reads/stores
remain unchanged. This preserves the1104-byte compact ABI, guards, Z3 owners,
stage/tile order, tracing, weighting and every optical equation/sample count.
Wet/default source and Prepare/Compose are unchanged.

This extends the already shipped indexed Compose method. An older Expand-only
trial was INCONCLUSIVE, not an established speedup:
`native-scene-layering-2026-10-25.md`. Including the lighting scalar reads here
does not make a new performance claim; reverse A/B is still required.

## Delegation And Checks

Cursor non-model `status` and `models` commands succeeded before one bounded
dispatch. Jobglass-indexed-base-20261028-v1-4049cdc4 completed100.529s, exit0,
two permitted files and no scope violations. Coordinator reviewed and applied
the small builder diff and new tests, then independently ran checks. This is
one successful recovery after prior empty timeouts, not guaranteed future
provider health or measured subscription savings. No automatic retry occurred.

- Node indexed-base/compact tests:17passed,2Naga-tool tests explicitly skipped.
- Canonical native-jolt BuildOnly: PASS16.00s; generated full production WGSL
  validation is separate from GPU execution.
- Actual Vulkan RTX3060Ti compact-vs-full fixture:55,944exact output channels,
  two reused frames,128/256tile boundaries/partial tails, poison and omitted
  stage controls PASS1.12s. This uses real generated entries with deterministic
  scene/atmosphere stubs; not full physical rendering or DX12 numerical proof.
  Retained `evidence/glass-indexed-base-2026-10-28/numeric-vulkan.txt`.

## Baseline And Open Acceptance

Actual ordinary native-jolt Orbit DX12,1280x800/internal640x400/FOV120,
Ray/reflections, detailed inside-pass Glass timestamps. Full20tiles x5stages
fit212of512query slots, so detail totals are not truncated.120frame median
windows are sums across all tiles, not one tile's cost. GPU clock snapshot
1905MHz/100% utilization. Retained baseline image and raw windows in
`evidence/glass-indexed-base-2026-10-28/`.

Final baseline windows: Prepare~5.885ms, Expand~3.146ms, local~1.140ms,
solar~6.50ms, Compose~2.73ms, Glass group~19.42ms. Earlier same-run windows
were~22ms; live clocks/time/other activity prevent a strict frozen-state claim.
Baseline executable is preserved locally at
`.air-agents/binaries/glass-indexed-base-reference.exe`, SHA256
8A7B7D0D481B2A389CC75BBA9F6B85D020591D2B89CB4876E57E609CE746425D.
Its full-ready process26900 exited normally before the candidate launch.

Sole candidate process33784/window81463578 is warming ordinary Orbit with
the same profile flags. Logs `.air-agents/glass-indexed-base-app.{out,err}`.
Revalidate it; do not duplicate or restart a live compiler. Next: candidate
full-ready image/errors, matched stage/group medians, then reverse A2 using
the preserved reference binary without reverting source. No FPS, startup,
ordinary candidate quality or production acceptance yet. Keep off main unless
the measured gates justify it; restore the prior production source if not.

## Candidate B Observation (Reverse Pending)

The candidate reached full-ready. Actual foreground image retains the astronaut,
tube, stars and Earth, no captured ERROR. Retained candidate.png and raw stage
windows show approximately18.65ms Glass, Expand2.480ms/local1.115ms, with
Prepare5.85ms/solar6.48ms/Compose2.72ms and Specular1.704ms. Clock snapshot
1905MHz/100% utilization. Compare A19.42ms/Expand3.146ms: apparent small win,
NOT yet a verified reversible improvement or a broad FPS claim.

Candidate compile observations Expand11.158s/local29.130s/solar154.82s were
longer than A's previously used shader observations; caches were not cleared
or controlled. No improved cold-start claim is justified by this experiment.

Candidate33784 exited normally. Reference executable SHA was checked before
launching the ONLY current process13240/window355469372. Its process name is
glass-indexed-base-reference, NOT gl-native; generic name-only gl-native checks
will miss it. A2 Orbit selected, live compiler. Logs
`.air-agents/glass-indexed-base-reverse.{out,err}`. Source remains candidate;
no code restoration or new build occurred for this reverse control. Next:
actual A2 full-ready stage/group windows and image, then accept/reject. Do not
duplicate the accepted B/numeric runs or restart A2 on a long compile phase.
