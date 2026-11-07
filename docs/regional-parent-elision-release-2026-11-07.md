# Regional Parent Elision Release

## Shared Implementation

Prepared against main412ef2af2c3c7a01d7456a8fe9746c1ab503f356.
`shaders/webgpu/regional-parent-elision.mjs` owns the exact measured single-call
regional function. Browser and native register that same pure module through
point-sample-fusion-registration.mjs. No host APIs, IO or QA dependencies enter
production. The QA capture tool now imports this same implementation.

`ray-pass-manifest.js::finalizeStageGraph` admits it only for final
`specular-expand.wgsl` with pointSampleFusion=true. Existing validation restricts
that domain to finite immutable single-point-v3, dry, cloud-free world data.
Other four Specular files and Direct/Glass/Glossy/monolithic roles stay unchanged.
Internal `regionalParentElision:false` is an exact baseline control; defined
nonboolean values reject even on otherwise unsupported graphs. This is an
implementation optimization, not an omitted effect or a new user-facing mode.

Computed regional weight must be exactly1 and interpolated fine value normal.
Zero/subnormal, missing and transition cases retain the old mix/coarse fallback;
NaN-weight complement is preserved. One coarse fallback call site avoids the
rejected three-site form. No source/detail/precision/budget/ABI changes.
Frozen original/measured function SHA and complete generated Expand comparison
are tested. Only known wrap comments/whitespace are normalized, after asserting
identical tokens; no arbitrary function drift is hidden.

## Measured Gates

Research commit9edab978d and docs/relief-regional-elision-2026-11-07.md retain
all raw hardware evidence. Same RTX3060Ti,20draws/16reheats/discard4, fixed5%
gain against BOTH controls:

| Backend | Before ms | Candidate ms | After ms |
| --- | ---: | ---: | ---: |
| Vulkan |17.358048|16.121440|17.365440|
| DX12 |13.659136|12.772352|13.649920|

Component gains7.12..7.16%/6.43..6.49%;168 images retain backend controls.
Current native/browser differences460VK/346DX and strict exit1 remain. These
are not whole-scene FPS, ordinary Chrome/Dawn/Metal or full parity acceptance.
All-stage elision failed its cost gate; only Expand is selected.

## Integration Checks

Source-worktree web build PASS191.8s with SHA-verified prepared geography packs;
native offline check PASS16.21s; shared pass assembly PASS. Focused28tests and
new production9tests PASS/0skip including actual Naga. Frozen older point/fusion
tests explicitly disable the newly separate optimization, retaining their
independent historical oracles rather than changing expected source hashes.
Broad research-tree tests also exposed older pre-wrap QA fixtures, whose repairs
and subsequent results must be recorded separately from selected release tests.

Selected main-tree tests, non-force publication, CI result and exact trusted
public HTTPS bytes are separate pending delivery gates. No ordinary browser
image/frame-time/startup verification is available here; do not bypass prior URL
policy stops or call replay speed whole-game FPS. Full original goal stays open.

## Verified Delivery

Selected release d97584d1273c3b78e79d7a8f1b96232ba28a3bce/tree
64ef2388ccdd68c25b540603627991ff7fc3e24c contains exactly8paths: three production
files, four standalone/compatibility test files and this receipt. Normal HEAD/
index were preserved by a private Git index; non-force main push succeeded.
No package/lock/Docker/workflow/scene/asset changes or QA dependencies selected.

Clean exported selected tree:3194total/3134PASS/0FAIL/60skip,165.83s. Existing
pinned node_modules and prepared BMNG tiles were locally junction-mounted,
without modifying tracked test inputs. One new metadata-capture test skips in
this clean tree; its actual source pins/equality and Naga were executed in the
source worktree. The broader research tree initially exposed stale historical
pre-wrap fixtures; strict shared projection and explicit regional opt-out keep
all three original SHA pins. After repair, a complete fresh run passes:
4320total/4281PASS/0FAIL/39skip,290.94s. No historical tool pin was widened.

Deploy42340552501 SUCCESS2026-11-07T05:00:04Z; build-push128307060547 and
deploy128307746069 succeeded. Runner disk gate passed; no cleanup/retry or extra
Telegram diagnostic was sent. Server build cache reuse/disk-after-build were
not independently measured. Source-data preparation is not GPU shader cache.

Independent normal trusted HTTPS verification finds the exact release revision,
clean build2026-11-07T04:58:43.572Z, declared HTML/bundle/UI-asset hashes. Public
app.5d337a33aa.js includes the Expand routing/disable flag; public
character.16683adb76.js includes the registered shared transform and exact
single-call/unit-normal WGSL. Full SHA/byte counts/markers are retained, not
inferred only from a green CI check. No browser execution/visual/FPS claim.

Lossless integration logs, selected-tree receipt, completed CI status and both
public checks: docs/evidence/regional-parent-integration-20261107/, raw hashes
in manifest.json. Full original engine/game/platform goal remains ACTIVE.
