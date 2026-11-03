# Clean-main Point Primary Integration

Candidate: `codex/point-primary-clean-20261103`, based on `2fa452b67`.
This is a private integration, not a public performance fix or native parity.

## Method And Ownership

- `env/browser/point-primary.mjs` registers the shared point writer without GPU
  work on import. Earth-only loopback `pointPrimary=1&framePerf=1` opts in.
- `rhi/webgpu-scene-buffers.js` owns the CPU point source alongside the actual
  relief publication. Commit, rollback and rebasing follow that publication;
  failed writes close the candidate rather than publishing mismatched data.
- `rhi/primary-point-seed-resource.mjs` and `rhi/point-seed-writer.mjs` prepare
  bounded per-view plans and encode a small compute depth producer. The writer
  borrows the existing pipeline cache; fences protect its owned slot resources.
- Only Trace adds group 2 and consumes positive candidate depth. Unsupported
  sources, rejected bundles and unknown pixels retain canonical tracing.
  Existing normals, materials and local-object competition remain authoritative.
- `shaders/webgpu/primary-planet-seed.mjs` adapts the canonical source before
  existing source-bank specialization and point fusion. Default source is unchanged.
  Native exports the shared writer WGSL but does not yet execute this CPU policy.

## Measurement Contract

The ordinary private point route can expose manual GPU bursts only with unique
`gpuBurst=1&gpuBurstStart=manual` flags. It requires ready core/reflections,
settled point coverage and mono free camera. Each batch starts a timing epoch,
drains final asynchronous timestamp maps, and records camera/source snapshots.
Stale-epoch results cannot enter a new batch. A changed snapshot invalidates
stability; reports deliberately retain `workloadCertified:false`.
Simulation freezes only during an active private batch or precision QA.
Point controls reject mutation while a batch is running. Scene abort removes UI.

## Evidence And Limits

Existing Chrome tab, HTTPS4173, built app `26f49ef5d2`, camera23N/0E/4000m,
788x559: ON/OFF captures both contain440492 body hits, zero miss/unknown and zero
invalid normal/albedo components. Raw reports live in
`docs/evidence/point-primary-clean-2026-11-03/`. This is coverage, not per-pixel
identity, new-main GPU cost, foreground FPS or moving-view acceptance.

Independent tests caught burst controls nested under the mutually exclusive
precision-QA gate. The controls now have their own GPU-burst gate. Focused16
tests passed, including readiness, delayed epochs, final map drain and busy UI.
The first subsequent full suite found one stale exact-source assertion for the
expanded simulation-freeze condition; it was updated while executable truth-table
coverage independently verifies that ordinary frames do not freeze.

Do not promote the research branch's14.4% fixed-pose timing as this candidate's
result. Public/default activation, native CPU preparation, moving HDR quality,
NVIDIA startup and full goal acceptance remain open.

Final pre-commit checks: full suite2920 tests/2912pass/8skip/0fail98.356s;
offline native checkPASS32.62s/52warnings; production buildPASS178.3s.
Built app02272d579d/characterada7e7d865 staged on the existing private HTTPS
path. The actual new page reaches the geometry preview; core/reflection shader
compilation is still pending at this observation. No final image/FPS claim.

Later observation: core/base reflections ready and manual240-frame epoch1
completed without console errors. Its snapshot still reported automatic aerial
`preparing`; therefore its cost is NOT accepted as a clean comparative result.
Raw batch retained as `batch-epoch1-pending-aerial.json`. A follow-up guard now
rejects requested aerial preparation/error before starting an epoch. Executable
readiness tests cover both states. Do not reuse this premature batch as FPS proof.

## Ready Clean-main Cost Gate

Actual built app02272d579d, same Chrome tab,23N/0E/4000m788x559:
ON/OFF/ON epochs2/3/4 each submitted240 frames; rolling120 timestamp samples
at completion. Whole-GPU medians5.701632/6.553600/5.767168ms;
p95 6.029312/6.8190208/6.094848ms. Thus12-13% lower median for this fixed view.
All three snapshots stable, same single-point-v3 bank, source/publication/camera,
active prepared aerial and ready base reflections. Console errors empty.
Reports remain `workloadCertified:false`; not foreground FPS or universal gain.
This fixed-view comparison is now closed; do not repeat it unchanged.

After moving camera east51.21m: same live-point-1, one source index, all440492
body pixels/miss0/unknown0. However changed-view preparation reached16ms on this
actual run (31 preparations during camera settling). This CPU cost is an OPEN
gate; do not enable globally or claim smooth movement based on fixed-view savings.

Actual compile logs separately retained: Trace8931ms, specularSolarLighting
28464ms, aerialProduce11143ms, aerialResolve10634ms. Shader startup is still
too slow; this depth producer does not solve that independent requirement.
Build/full/native checks above predate the final aerial timing-readiness guard;
its20 focused tests passed. Runtime batches use the pre-guard bundle but were
manually verified fully prepared, and that guard does not change WGSL/render work.

## Ordinary Earth Start Observation

Actual app00f5e783ae, ordinary `scene=earth` without geographic/precision QA
pose, ball/follow camera, ready base reflection/atmosphere. Saved ordinary-on.json
contains439682hits/810miss/0unknown:37788character,391996ordinaryobjects,
9898body pixels of440492total. The optional depth plan qualifies110320pixels
but most are occluded by closer authored objects. PreparationCount526,
last2.5ms/max19.1ms/index1 during normal follow updates. This is materially
different from the closed overhead view and is NOT default-admission evidence.
Do not infer a near-ground win from the overhead12-13% result. A controlled
ordinary-workload cost/quality gate remains open. Low-clock1Hz overlays are not
foreground FPS. Image and report retained; no public point activation.

The independent idle-camera helper fix was isolated from current main2fa452b67
and pushed to main2a092654. It contains no point resource, CPU interval changes
or private QA code. Its deploy41588488359 is separately monitored; a push alone
does not prove public delivery.
