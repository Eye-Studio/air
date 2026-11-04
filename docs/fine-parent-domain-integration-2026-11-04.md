# Fine Parent Domain Integration Contract

## Implementation Checkpoint

Shared implementation now connects the optional representation to initial
planetary loading, actor residency and camera residency, not just the numerical
fixture. `fine-relief.mjs` retains a 16-word actual owned parent summary and
16-word cached domain metadata; `fine-parent-representation.mjs` relocates point
descriptors without retaining a duplicate global height array. Physical fields
and default GPU packets remain canonical. Unsupported dual-fine stays canonical.

Browser opt-in is loopback-only, with exactly one `framePerf=1` and one
`fineParentDomain=1`, plus an enabled global-relief scene policy. One immutable
scene boolean configures all producer paths and the renderer session. The RHI
rejects extended hints with the option off before writes/allocations. Metadata
admission is shared by source-capability selection and recursive scene-buffer
validation; an absent bridge rejects extended uploads, not legacy uploads.

The manifest applies domain routing after pinned specialization, directional
rewrites and point fusion/elision. Full-graph testing found and fixed the Solar
ERP parent fallback variant: insert the conservative domain branch before its
existing local-ERP calculation, retaining that calculation when unavailable.
Both point-support and fine-support entry caps apply. Ordinary and directional
source anchors remain exact and reject unknown shapes rather than silently
skipping a transform.

Verification so far (not whole-scene acceptance):

- 14 producer/representation tests pass after eliminating full-packet metadata
  copies; 10 host/stream tests pass, including physical-field preservation,
  primary restoration, async preparation, rollback and failed packing.
- All 130 actual generated primary/Direct/Glass/Specular/Glossy modules across
  full, overview, single-point, pair and fused directional cases pass Naga with
  `AIR_WGSL_VALIDATE` pointing to the existing native validation executable.
  Explicit option-off output equals omitted-option output. No GPU claim here.
- Independent bounded source review found no actionable issue in the four
  RHI/manifest/domain-transform files; producer/admission and runtime were out
  of that review's scope.
- Web build completed in 102.8s. Candidate app `app.eed7fb2a93.js`, module bundle
  `character.ef8d7069ea.js`; source revision e5effaa8 plus local changes. Existing
  WASM/assets were reused, not newly compiled or globally revalidated.
- `tools/stage-built-scene-candidate.mjs` publishes only content-addressed
  bundles and a new private HTML/manifest directory under an existing HTTPS
  host. It verifies bundle hashes, UI identity and WASM/Jolt byte identity;
  ordinary HTML, ordinary manifest and world assets remain untouched.

## Actual Scene And Nested GPU Follow-Up

The existing Chrome tab completed the full-source scene at
`https://localhost:4173/tests/fine-parent-scene-integration-20261104/?qa=planet-shadows&framePerf=1&gpuPassPerf=1&fineParentDomain=1`.
No restart was issued. Last observed reflection-warmup timer was 555s before
completion: this is explicitly NOT fast-compilation acceptance. Screenshot
inspection showed ground, house and reflected spheres; atmosphere/reflections
reported ready, Jolt geographic collider active, console errors zero. The HUD
obscured the character, so this is not character-silhouette/quality acceptance.

The 120-sample DOM projection reported RAF median1007.70ms, CPU25.15ms,
GPU119.90ms, direct15.34/glass12.85/specular51.15/atmosphere18.87ms. Independent
`nvidia-smi` observed RTX3060Ti at210MHz/P8. This is an UNQUALIFIED cost snapshot,
not foreground FPS, speedup or an A/B result. This QA deliberately selects full
source; ordinary Earth adaptive-source performance requires its own gate.

New nested GPU acceptance then ran in the SAME tab at
`/tests/fine-parent-nested-qa-20261104-owned-v1/`: PASS, 54 distinct coordinate
probes, 152 row/variant cases over 12 scenario/variant combinations, each with
canonical, enabled-legacy and extended arms. Actual owned synthetic constant
global/fine/point fields independently specify core/blend/moat/transition
expectations. Includes point regions outside fine support, separated and
overlapping camera regions, active-point trace preservation, spatial entry caps,
bit-exact enabled-legacy controls, NaN poison and per-row completion. All GPU
error counters zero; buffers/maps/queue/device retired. Eight fixture modules
also passed explicit Naga, and six focused fixture tests passed independently.
Tracked actual projection and hashes:
`docs/evidence/fine-parent-nested-gpu-20261104.json`. This is samples/support
acceptance, not a new whole-root/image/performance proof or native runtime.

Additional controls: relocated actor/camera rebases write only their128-byte
frames at shifted descriptor offsets, validate both frames before any write,
and preserve the extended generation through rollback. Seven focused admission/
private-staging tests pass. Offline native cargo check passes in8.27s using the
existing target cache (52warnings); do not call this a native GPU run or parity.
Final follow-up full suite: 3006total/2966passed/40skipped/0failures,
58185.9997ms. The six nested-fixture tests (including all8Naga modules) also ran
with the explicit validator independently, with zero skips. The full suite does
not configure that optional host; distinguish these two executions.

Default remains OFF; no public/native runtime promotion is authorized by these
checks alone. NEXT representative adaptive-source and authentic secondary-ray
cost gates, not unchanged single-v1/nested-sample replay or another full-source
cold warmup. No separate server/tab/terminal window was created. The final tab
is the finished nested fixture, with no running GPU owner.

The first integrated full suite exposed 36 stale harness failures (new captured
policy absent from extracted-function fixtures, exact argument-list assertions,
and QA import closure). A bounded worker updated mocks/explicit expectations,
added true/false forwarding checks, and passed 78 affected tests (3 unavailable
compile checks skipped). Final full rerun: 2997 total, 2958 passed, 39 skipped,
zero failures, 55302.8177ms. Dedicated 130-module Naga run above passed separately;
its optional host is not configured in the full-suite invocation. No assertions
were removed to force a pass. Default pass assembly also passes separately.

Continue0706b25d, defaultOFF. Physical fine/point fields and their default
gpuPacket bytes stay canonical. Optional render representation is produced
separately at renderer publication, preserving heights/collision. Matching
consumers are configured BEFORE any extended packet can publish; new hints
are rejected by a renderer with the optionoff. No producer-only default rollout.

## Shared Admission API

New `engine/terrain/fine-parent-trace-admission.mjs` exports:

- `assertFineParentTraceTrailer(packet, {offset, limit=packet.length,
  parentBound=packet[6]})`: validates the16word v3 trailer at the exact end of
  the primary602fine height array. Reject malformed pointers, extents, tags,
  bounds/nonfinite geometry, latitude/longitude coefficients inconsistent with
  packet11/12, and reserved words. Returns a frozen descriptor. This validates
  representation, not source ownership or a numerical Lipschitz proof.
- `hasFineParentTraceHint(packet)`: classification only, not admission. True for
  v1 singlefine nonzeroheader15 or v3/v4 parent1 nonzeroparentpointer atd+1.
  Dualfine parent2 is NOT this extension. Renderer uses this to reject an
  extended packet when its static consumer option isoff, before allocation.

Browser bridge is `window.EngineFineParentTraceBounds` with these exports;
the RHI classic validator must reject an extended packet if bridge ismissing,
while leaving legacy admission unchanged. Engine source-capability admission
imports the same module directly. Do not duplicate metadata validation logic.

## Point Packet Relocation

Fine source gains an optional render request and retains its actual parent
summary (not a duplicate global height array). Final representation inserts
the16word trailer BEFORE existing point descriptors/heights. For v3/v4:
header15 and every point descriptor/data offset shift by16; each parent1
descriptor d+1 becomes the fine trailer offset. v4 actor d+37 camera pointer
also shifts. No point-frame numeric values/heights/bounds change. Parent2/dual
fine and overview sources retain the original full canonical representation.

Validators must exclude metadata words from elevation envelope scans, admit
the extended fine parent in nestedv3/v4, preserve strict payload extents and
reject malformed candidates BEFORE writes/allocations. Source capability names
remain full/overview-v1/single-point-v3/point-pair-v3-v4; compatible shader
specializations must admit the extension explicitly, not silently force full.

## Shader Ownership

New root-domain sampling is allowed for direct singlefine or OUTSIDE ALL active
point supports. Nested point use caps distance at BOTH parent-child and point
entry. Never route around an active point field due to its geographic position.
Point/dual/overlap fallbacks must preserve the existing bound/field policy.
Source specializers have pinned originals: preserve their normal old-source
pins and install optional extension AFTER specialization, with explicit shape
checks. Default output must stay byte-identical. Shader-bank/session option is
static; all mandatory/optional/later banks receive it. Existing transactional
publication awaits and commits the prepared matching bank plus GPUdata together,
with rollback/history invalidation intact.
