# Same-Frame Specular Sky Work Admission

## Purpose And Scope

Research on main-derived b5c791c7, branch codex/adaptive-sky-view-20261102.
This is NOT the rejected screen-geometry method (a680d5aa), a terrain hierarchy
retry, or an exact temporal cache. No game/default/native scheduling changed.
The shared WGSL plus host resource owner now classify potential Specular sky
consumers from the current primary G-buffer and emit same-frame indirect work.
There is no atmosphere LUT producer/consumer integration or FPS gain yet.

Historical root receipts sky-view-lut-2026-10-29.md and sky-view-cache-2026-10-29.md
are on research a609e626, not main: the unconditional LUT improved one surface
view but regressed space; moving Sun invalidates exact result reuse. Do not
repeat those tests unchanged. The material delta here is current-view GPU
admission and producer skipping, not another texture/cache name.

Angular atmosphere tables are a documented production technique in
[Hillaire's paper](https://sebh.github.io/publications/egsr2020.pdf) and
[Epic's Sky Atmosphere documentation](https://dev.epicgames.com/documentation/en-us/unreal-engine/sky-atmosphere-component-in-unreal-engine).
These references motivate the approach, not Air quality/performance claims.
No external shader code was copied in this checkpoint.

## Shared Contracts

shaders/webgpu/specular-sky-demand.mjs returns separate classify/finalize WGSL.
Canonical primary decoding and reflection eligibility are source-tested against
ray-pro-gbuffer.js and ray-pro-effects-reflect.js: flags, rigid/character
overrides, glossy exclusion, distance fade and reflectivity threshold. These
are POTENTIAL consumers, not proof of secondary sky misses or profitable work.

Classify uses group0/0 FrameUniforms, group1/0..2 read-only rgba32/16/16float
G-buffer, group2/0 atomic counters16B and group2/1 uniform config16B. Workgroup
8x8 reductions limit global atomics; all lanes execute uniform barriers even
for partial edge groups. The config is width,height,minEligible,generation.
Finalizer reads the same uniform/counters/config and writes group2/2 output32B:
eligible,admitted,generation,completion,x,y,z,pad. Completion0x534b5931 requires
all view pixels processed and a matching view. Indirect args at byte16 are
32,16,1 for a FUTURE256x128 producer, or zeros. MinEligible must be positive.
No profitable threshold has been established. Dry/clear topology is a CALLER
admission requirement; it is not encoded or magically inferred by this module.

Physical eligibility requires finite frame/body, atmosphere enabled, radius>1,
and camera height[0,.85*100000*atmosphereColor.x]. Unsupported/invalid demand
must retain canonical rendering, not skip lighting. No scene-name heuristic.
Consumer output can be bound as uniform, avoiding a ninth storage buffer when
the seven scene buffers plus continuation scratch already occupy eight slots.

rhi/specular-sky-demand.mjs owns bounded per-view config/counter/control buffers.
Same-frame slots and uniform aliases reject; beginFrame requires previous
submit/abort. afterSubmit must follow actual queue.submit; abort means caller
must NEVER subsequently submit that encoder. Dispose rejects unsubmitted work,
fences submitted resources and retains ownership for retry on fence failure.
Replaced resources retire only after a successful fence. Both counters AND
control/indirect outputs clear every encoded view. There is no GPU readback in
the owner and no assumption of cross-frame atmosphere reuse.

Shared module selector now recognizes WGSL atomic builtin functions. Unknown
functions still reject. Complete canonical headers need their real hash helper
before normal dependency pruning. Fixture uses a canonical dependency-pruned
header; new shaders pass through the actual shared selector and Naga.

## Executed Evidence

Independent Mendel supplied factory/tests and reviewed coordinator owner/fixture.
Review found unsubmitted disposal, uniform alias and fresh-allocation reset-test
gaps; guards and adversarial tests were added before the final GPU execution.
The earlier two8case reports are preserved, not misrepresented as final tests.

Actual same Chrome3/tab1570325110 on existing HTTPS4173, NVIDIA Ampere:
22cases PASS, errors[], deviceReleasedtrue. Partial17x9 view counts153; right
eye uses offset17 in a34x9 target. Low demand/space/disabled atmosphere deny
producer work. Reflection-off/low-reflectivity/water/ring/glossy/fade deny work;
character/rigid overrides agree. Height85000 accepts/85001 rejects at scale1;
NaN/negative height deny. An actual indirect-dispatched witness runs only for
admitted views. Reused-allocation controls positively warm the SAME buffers
before omitting classify/finalize; old admission/arguments do not survive.
Readback is independently poisoned before copying, generation/padding checked.
This is not an all-material/all-pixel/stereo-headset or atmosphere image proof.

Final owner SHA7229fa0b8c110067ca64004501615bd78c59d32a4745c25f3db0832b6068764f;
shaderd65e9c65cf466d38a906a12b7d3a107f13ab657675dd35197d1331f1675b345b;
selector5a701a9437559feeebcf5e6f7883400fb85045f5207ada2f8bc582d98e326220.
Exact served closure and report are retained under docs/evidence/specular-sky-demand-2026-11-02/.
Focused14tests PASS including two actual Naga modules; mocked lifecycle tests
are not separate native runtime evidence. Final broad2879tests:2848PASS31skip/
0fail71.059s; assembly PASS. No full npm build/native runtime gate was run for
this uninstalled component; none is claimed. Canonical live application sources
remain main's, except shared selector recognizes additional standard builtins.

## Next Integration Gate

Connect AFTER primary trace and BEFORE Specular sky consumers, in separate
passes. Reuse the existing angular mapping/equations, initially rebuild every
admitted frame; no stale-Sun tolerance. Keep only Specular sky approximation
optional, bounded surface aerial/direct/shadow/cloud policy canonical. An
unprepared/unsupported source/cloud/view bank must select canonical transport.
Do not repeat the old globally rewritten all-sky method by default.

Predeclare >=5% whole-GPU median improvement against BOTH fixed controls and
<=2% p95 regression INCLUDING classify/finalize/producer overhead. Measure
low-demand/space fallback overhead too; no reduced-feature comparator. Physical
HDR angular error/day/night/horizon/moving-view transitions, source generations,
stereo/native ownership and full production startup remain OPEN. No claim that
two tiny compilation successes fix the existing long production Solar compile.

```text
node --test tests/specular-sky-demand.test.mjs tests/specular-sky-demand-owner.test.mjs
node tools/specular-sky-demand-fixture.mjs <existing-HTTPS-test-directory>
```
