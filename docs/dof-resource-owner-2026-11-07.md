# Optional DOF Resource Owner

Backend integration module, NOT ordinary browser/native activation or release.
Full original project goal remains active. Binned filter numerical evidence is
in `dof-binned-gather-2026-11-07.md`; its phase/occlusion/quality gates stay open.

## Implementation And Host Protocol

`engine/render/dof-view-plan.mjs` is a pure shared render-domain plan: source
rectangle, separate-eye ceil-half extent, floor-half mip sizes up to6levels,
fresh48B producer/composite packet and16B gather packet. Frozen shape metadata
and packet snapshots do not alias caller arrays. Positive optics must remain
positive after f32 conversion. Source dimensions<=65535 protect reducer products.
Logical texture bytes are8*(4*sumMipArea +2*halfArea), plus64uniform bytes;
these are not driver-aligned physical VRAM measurements.

`rhi/webgpu-dof-owner.mjs` owns four mip textures, two blur textures and two
uniform buffers PER view key, independent of game/scene/world data. Shader
factories are injected; no scene closure is compiled. Constructor/default-Off
preparation creates no GPU resources, modules, pipelines or dispatches.

Host sequence is explicit:

1. Call `prepare({enabled: aggregatePhysicalDofDemand})` and observe its promise/
   stage status. Compilation coalesces; view textures allocate only on encoding.
2. `beginFrame()`, then `encodeView(...)` at most once per stable view key.
   Enabled-but-unprepared returnsfalse for a progressive plain-output fallback.
3. Actually call the host queue's `submit`, THEN `afterSubmit`; alternatively
   abandon that encoder, THEN `discardFrame`. The owner does not verify an
   external queue submission happened and callers must honor this ordering.
4. Dispose only after submitting/discarding an open frame. Disposal drains
   preparation and retirement; it is not an encode-path or per-frame wait.

Each key has distinct uniform buffers, so both eyes encoded before one submit
cannot overwrite each other's packet. Subsequent submitted frames reuse those
buffers through queue-ordered writes. Stable views reuse textures/bind groups.
Changed texture identity invalidates binding caches; resizing retires old
bundles, and unused keys retire at frame completion. External inputs/outputs
are borrowed, never destroyed by this module. Depth needs sampled+storage usage;
HDR input and output must be DISTINCT rgba16float textures with matched bounds.

Retirement waits for submitted work, not just CPU encoding completion. No fence
is requested on a steady frame without retirements. A failed/throwing fence
quarantines references until actual device loss; failure alone does not prove
safe destruction. Device-loss cleanup can discard an open frame. Cleanup errors
remain observable. Default budgets256MiB/view,512MiB retained total,8view keys
bound outstanding targets before allocation; they are configurable policies.

Off during preparation stops unissued later stages. An already issued driver
compile cannot be cancelled; completed passes are reused on re-entry rather
than recompiled. Closed owners cannot publish late pipelines. Stage status keeps
completed milliseconds for future UI checklists; no UI has been routed here.

## Actual Verification

`tools/dof-owner-gpu.mjs` uses the REAL owner, not a separate hand-coded dispatch
sequence. Final serialized owned D3D12 job27916 exited0/0.764s total job time
under existing6GiB/120s/4GiB-free/256MiB-output guards. Validation/device errors
are empty. No browser policy bypass or driver/security/counter changes.

- Three modes match every output byte of the independently executed shared
  four-stage image chain retained previously. Each128x80 view retains logical
  150144bytes across modes, not a newly allocated set each frame.
- A left63px view leaves the right region's NaN poison untouched. Left63/right65
  are then encoded together BEFORE one submit. Red/blue HDR remains isolated;
  original alpha0.375/0.625 is preserved exactly. View keys own separate targets.
- Off removes active view bundles; completed disposal has zero retained bytes
  and retirement jobs. This is a narrow owner lifecycle result, not proof of
  whole application leak freedom.

Evidence `docs/evidence/dof-owner-20261107/` includes normalized exact owner/plan
sources, four WGSL sources, report and five complete output readbacks. Owner
source SHA `fbbbee7486bb09a8522bcb25e600004cc00d17a863b65ce5444fb2bb0e8a8d83`;
plan SHA `568f11844b6c935de736b74918fe72ec69d93d9077a96860ab950506f5b9ed11`.
New retained tests reconstruct source identity, byte equality and every eye
pixel. Wall compile-stage timings in the receipt are not cold-cache guarantees.

Four pure-plan tests and nine fake-device ownership tests cover Off/unprepared,
coalescing, steady reuse, odd eyes, resize/fences, duplicate keys, aliases,
budget rejection, allocation failure, mid-encode discard/recovery, cancellation,
fence failure quarantine, device loss and changed uniforms. These mocked tests
do not execute GPU work; the actual GPU evidence above covers the successful
resource/binding/dispatch path. The independent Codex worker implemented the
plan/tests and reviewed the owner; coordinator owns integration and GPU checks.

## Remaining Work

Ordinary HTML/module registration, render graph and Rust host DO NOT import or
activate this module yet. Connect only after complete atmosphere/character/
rigid HDR composition and before existing optics. Keep raw HDR available to
the exposure meter, choose the resolved output binding explicitly, and avoid
old outputDof/Smooth postfilter running a second time. Preserve per-view offsets
in delayed character/rigid final-output records and bind the frame lifecycle to
actual queue submission/cancel paths. Do not change game/physics dependencies.

The binned filter uses only near/far color level0, while this initial owner
retains the four-plane reduction used by the byte-equality fixture. A later
support-only background/radius reduction can remove unused color mips; measure
the FULL chain rather than extending the existing gather-only cost claim.

Native export/Naga validation, mirrored native ownership, asymmetric XR lens
contracts, real scene images/console/FPS, phase/bin-edge and near visibility
remain unaccepted. Do not deploy this backend module alone as fixed game bokeh.

Verification summary:60focused optics/plan/owner/retained-GPU tests PASS after
the final demand-cancellation changes. The existing full Node cohort also
completed exit0; final owner edge cases were rerun separately afterward. No
unchanged production bundle or active-native build was repeated for this
unregistered module, and no shader assembly was relabeled native execution.
