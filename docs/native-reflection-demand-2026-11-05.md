# Native Reflection Demand

Status successor: implementation selectively ported to clean main as
f5fc94157fa56374d87fdf42c52638476e01f988. Its three actual GPU gates,107regular
native tests,2963Node tests and build passed independently. Deploy41975502953
SUCCESS; trustedHTTPSrevision/5bundles/4UIassets and actualsame-tab publicmenu
verified (app8019e37a41). Runtimef5fc94157 isLIVE; latermain00343b092 isdocs-only.
This does not update or accept the running Windows application.

## Findings And Implementation

Independent read-only platform audit found that native Glossy/Indirect had
dispatch gates, but a published Specular family ran every frame even for dry,
explicitly OFF, non-GI frames. Scheduling also omitted the GI dependency when
reflections were OFF in Lab. This is a native parity finding, NOT the cause of
the browser Earth slowdown.

`engine/render/reflection-demand.js` now owns the existing Glossy predicate as
`needsGlossy`; browser drawView calls it with unchanged f32 thresholds/force
semantics. `native/tools/export-reflection-demand.mjs` executes this canonical
policy and exports the sixteen feature-fact combinations into Cargo OUT_DIR.
`native/build.rs` tracks both sources and regenerates the table before compile.
No hand-maintained Rust decision table, shader fork or new setting is introduced.

`native/src/gfx/pro_frame.rs::FrameOptions` packs f32 eligibility facts, retaining
undefined i32 count-conversion domains conservatively. Its `skip_specular` flag
is false by default for existing explicit graph callers. Production OFF frames
can skip the entire transport encode, but water/GI/Glossy consumers always
retain it. Timestamp slots3..6 remain written, even when no dispatch occupies
the corresponding span.

Glass remains independent: world profiles still schedule the existing combined
Glass/Specular preparation because primary transmission must not disappear when
reflections are OFF. When bypassing Specular, atmosphere reads current Glass
output (or Direct in Lab), never a stale Specular texture. This change does NOT
yet split native Glass and Specular compilation into independent jobs.

`renderer.rs::schedule_optional` uses the same FrameOptions dependency decision;
path-mode GI in reflection-OFF Lab now requests its prerequisite family. Native
shader source and layouts remain unchanged; one extra atmosphere bind group
selects an existing color texture, not a new image or GPU pass.

## Actual Verification

`docs/evidence/native-reflection-demand-20261105.json` links the raw Vulkan
test log and source hashes. Actual RTX3060Ti/driver617.42, one headless fixture:

- Full OFF pipeline supplies the reference. Two bypassed OFF frames each match
  all936 output bytes while468 poisoned Specular half-words remain untouched.
- ON restores the original reflected frame byte-for-byte and replaces poisoned
  output with finite values. GPU validation scopes pass.
- Existing native authored Lab checks also pass:149actor pixels/silhouette
  changes,1218full-BVH floor-shadow changes,150actor motion-focus pixels.

This is numerical GPU acceptance of Lab bypass/recovery, NOT inspection of the
running Windows game, browser/Earth FPS, startup speed, native WorldDry Glass
or water image parity. Source guards cover mandatory Glass/water dependencies;
their new WorldDry bypass color path still needs an actual scene GPU gate.
The original desktop window/HTTPS server were not restarted or duplicated.
The WorldDry/water gap stated above describes the initial Lab-only checkpoint;
the successor section below records its later executed gates.

Focused Node policy/export/lifecycle checks:22PASS. Native final regular library
suite:174PASS/0FAIL/24ignored; includes all16 shared fact combinations, float
thresholds, NaN/infinite and out-of-range count domains. Ignored GPU tests are
not counted as executed by that regular suite; the explicit Vulkan test above
was run separately (1PASS/6.03s). Independent validator reported no actionable
source correctness findings; it did not perform GPU acceptance.
Final full Node suite:3563total/3508PASS/55SKIP/0FAIL in58.136s.
Web build PASS120.2s (research dirty revision18246a488, app9aa9375231,
character4d8992f8c8; NOT a deployable main-release provenance claim). Assembly
validator PASS; final offline gl-native check PASS16.58s/56existing warnings.

Two verification repairs are explicit: the initial added GPU fixture moved the
non-Copy previous-camera field; it now supplies its intended None explicitly.
The first full Rust suite found an unchanged roof test incorrectly assuming
the DEM player spawn was below the house. The test now derives its under-roof
point and clear-sky control from the authored house bounds, preserving strict
zero/clear/night assertions; no production visibility code changed. The first
full Node suite also exposed its old inline-Glossy-expression extractor; it
now executes the real call with the canonical policy, retaining f32 edge cases.

## Limits And Next Gates

### Successor: Actual Glass And Water Gates

The previously pending scoped Vulkan gates have now executed on the same
RTX3060Ti/617.42. `reflection_demand_gpu_tests.rs` uses the authentic Orbit
125m-radius tube and a primary-transmitted emissive sphere beyond the shell.
All221 primary pixels are Ring; center shell248.4768m precedes the entire
emitter (near edge258m). Two actual OFF frames match all1768bytes EACH of color,
focus and Glass; poisoned Specular remains untouched and poisoned Glass is
overwritten. Emitter removal changes center1.43457/.91846/.45923 to zero; full
reference recovery matches every retained image. Explicit test1PASS/16.56s.

`lake_optics_gpu_tests.rs` now compares current FrameOptions to the former full
graph for all10 above/below-water modes. All6600bytes of every image match
(66000total). Wet/no-reflections explicitly sets skip_specular=true on the host,
yet the WorldWater guard overwrites poisoned Specular with finite output.
Primary-water flags, Beer omission and emitter omission controls pass. Explicit
test1PASS/52.92s. These are new demand-policy gates, not an unchanged replay of
the historical water-quality test. No production shader/default changed here.

Raw logs and source-bound projections: evidence/native-reflection-{glass,water}
[-gpu]-20261105.{json,log}. WorkerLinnaeus wrote only the bounded Orbit GPU test;
coordinator reviewed, registered and executed it. Workerclosed/no live GPU jobs.
This closes the candidate's scoped WorldDry Glass/WorldWater retention gap, not
ordinary Windows app, Metal/DX12, whole-scene quality/FPS or browser Earth.

No measured FPS gain, browser Earth fix or public deployment follows from this
patch. Clean main integration and the native application still
need their own checks before broad native acceptance. Primary Earth performance,
NVIDIA startup and all original cross-platform goals remain open. Defender
submission remains deferred; no quarantine/exclusion/security changes were made.
