# iPhone frame pacing and optimized builds

User reported stutter in Lab on the first iPhone Air installation. That build
used Cargo dev (engine opt-level2; many dependencies unoptimized).

## Reproduced causes and changes

`App::about_to_wait` updated gameplay and its FPS counter on every event wake;
`update_frame` selected Poll. UIKit event frequency is not frame frequency.
The visible816FPS was an event-update artifact. The iOS-only path now updates
once immediately before render on RedrawRequested. Other hosts retain their
existing update scheduling. iOS waits for a60Hz deadline; when a frame is late,
redraw is queued with a future1ms wake for the next UIKit turn. Never give an
expired deadline to winit's iOS timer: that would restore near-busy polling.
No surface still selects Wait, and resume resets last_frame.

Xcode Release now selects real Cargo `--release` (including dependencies);
Debug retains dev. Shared WGSL, authored scene, render scale, reflections,
shadows and post settings are unchanged. Opt-in `AIR_NATIVE_START_SCENE=lab`
supports reproducible device diagnostics; ordinary launches retain the menu.

## Device diagnostics

`AIR_FRAME_PROFILE=1` on physical Air/A19Pro/Metal. Matching Lab Ray, internal
1368x630, reflections=true, graph revision1, warmed120-frame windows:

- Old scheduling/dev initial CPU median preparation~0.076ms, character5.55ms,
  acquire20.8ms, encode9.8ms, submit0.08ms, present0.03ms.
- Later dev windows slowed to character6.9ms/acquire37.5ms/encode12.6ms.
- Pacing-only/dev initial costs essentially unchanged; later HUD18FPS and
  character6.6ms/acquire34.4ms/encode12.2ms. This fixes update ownership and
  misleading FPS, not GPU workload or the whole stutter by itself.
- GPU timestamp arrays were all zero despite advertised feature support.
  Treat them as unavailable, not free GPU work. Acquire includes waiting;
  CPU component medians are not a measured GPU pass profile.

No thermal telemetry or independent displayed-frame measurement was taken.
Sequential windows can drift; do not infer a thermal diagnosis from drift alone.
## Release execution

Optimized Release build and strict signing check pass; installed on both phones.
App bundle shrank from255MiB(dev) to93MiB(release). A16 menu rendered again.
Air's first warmed120-frame window at the same1368x630/reflections=true records
CPU medians `[0.191438,11.1529165,21.3570625,3.3894995,0.135104,0.070021]` ms.
Encoding is lower, but character preparation is higher; summed component
medians do not establish a whole-frame improvement. No stable60FPS claim.
The run was interrupted by background/resume. Subsequent automatic launch
failed with FBSOpenApplicationErrorDomain7 / device locked; user asked to
unlock and keep Lab foreground for30seconds. No lock bypass attempted.

Nine scoped native host/window source tests pass after the scheduling/diagnostic
changes; Release actual compile/link passes. No shader math or quality changes.
User clarified: diagnose the cause and preserve quality. No lower-quality
default is authorized or applied.

## Controlled exclusions on Air

`AIR_DIAG_FIXED_VIEW=1` ignores gameplay input for the diagnostic run only;
same Lab Ray1368x630, normal scale and fixed camera. Each variant fresh process,
22s foreground, warmed120-frame windows. Baseline repeated at end. Actual
screenshots inspected: same height1.14m and neutral controls in every variant.
First earlier moving-camera run is exploratory and not the controlled receipt.

| Variant | Screenshot redraw FPS | Last CPU character/acquire/encode medians (ms) |
| --- | ---: | --- |
| Normal | 21 | 11.823 /31.729 /4.410 |
| No reflections | 31 | 11.431 /18.218 /2.292 |
| No character rendering | 25 | .000083 /35.021 /4.808 |
| Neither | 43 | .000083 /17.124 /3.175 |
| Normal returned | 21 | 11.899 /31.426 /4.423 |

These are approximate redraw rates, not external display-frame measurements.
Exclusions establish both significant workloads, not exact per-pass GPU times.
No-character removes CPU skinning/refit/uploads, BVH shadow traversal, raster
and composition; gameplay/Jolt still run. It does not isolate skinning alone.
Reflection exclusion means Lab Ray specular/glossy demand, not every secondary
ray in arbitrary scenes. Retained bindings stay valid; zero BVH counts disable
stale geometry use. Native actor has65691vertices/94800triangles/189599BVH nodes.
Per-frame full BVH12134368B + three posed streams2364876B =14499244B uploaded,
in addition to CPU computations/validation/staging and ordinary scene data.
Do not attribute all CPU time to transfer bandwidth or all GPU time to the actor.

Raw fixed-run logs/screenshots are in the originating Mac chat's work directory;
machine-readable CPU summary exported as iphone-air-profile-results.json.
Metal System Trace attach by PID and name both could not find the live app;
no Instruments trace or per-stage hardware timing is claimed. wgpu timers
remain allzero/unavailable. No blind repeated Instruments attempts.

After all5runs, relaunched ordinary Lab with no diagnostic exclusions, no fixed
input and no profiling. Full character/reflections and touch control restored.
Quality defaults unchanged. The measured bottlenecks are diagnosed, not solved;
next preserve-quality work is actor CPU/GPU data ownership and reflection pass
cost attribution. These tests do not qualify other scenes or mobile parity.
