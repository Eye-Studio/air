# Local Lighting In The Shared Query Pool

Previous turn was progress:2bf16cc34 pushed sky/surface composition and explicit
RHI wiring. This step moves local shadows into that SAME query pool. Full goal,
ordinary startup/FPS and platform parity remain incomplete.

## Source And Layout

`shaders/webgpu/ray-direct-query-composer.js::composeSkySolarLocalTransport`
uses the existing sky/solar composer AND canonical local-shadow factory. It
translates their storage access, not emitter formulas or intersection math.
464B records/29MiB maximum256-squared tile remain, no extra bindings/buffer.
15catalog IDs correspond to12distinct modules. Four body IDs share identical
WGSL/layout/pipeline; local body/character Z5, sky Sun Z13, view/surface Z1.
Execution remains tile-major16dispatches without line capability or56with it.
Repeated body execution is not repeated pipeline compilation.

Only ordinary rows use local kind `skyActive=2`. Slot roles:
- Queries0..4: origin/state/direction in original query origin/state/position.
- Queries5..9 root scalars: original maximum source distances for lanes0..4.
- Queries10..12 position components: nine emitter visibility coefficients.
- Metadata: factor16,emitter20,preparedEmitter24,kind28,error32,sampleCount36.

Sky/ring early-outs precede ALL local writes. Kind2 chooses local body semantics
before interpreting sky phase; sky/surface kind1 retains its original protocol.
Local sample states0inactive/1blocked/2body-pending/3character-pending/4clear are
not interchangeable with sky states. Headlamp remains character-before-body;
sampled lines remain body-before-character. Source positions, normal offsets,
directions, maximum-distance predicates, analytic factors and reduction order
are copied from the existing factory. No normalizing a biased-origin delta.

Parallel body lanes write only their own state. Nonfinite roots mark that lane
invalid; the serial reducer records the shared error, avoiding concurrent
non-atomic writes to a single per-pixel error word. This branch is source/Naga
checked, not a separate injected-NaN GPU qualification.

Local-color completion returns ordinary rows to inactive kind0 before the
surface extinction gather reuses slot0. Unfinished local color retains kind2
and errors. Surface cached-optical failure MUST also set the shared error: a
headlamp emitter count1 otherwise collides with the surface inactive sentinel1.
The first full negative-control run exposed this; corrected before acceptance.

## Browser And Native

RHI/controller existing flags `primarySkyQueries`, `primarySolarQueries` and
`localShadowQueries`, all explicitly true, select this graph. Sky+local without
solar still rejects. Clear banks use shared464B plan; cloudy banks keep canonical
16B/five-stage plan and atomic publication. Generic repeated-schedule selection
checks actual manifest IDs, not the local flag alone, so cloud publication cannot
request a nonexistent local schedule. Existing opt-ins/defaults remain unchanged.

Native `assemble-shaders.mjs` loads the same factories. Strict
`AIR_PRIMARY_SOLAR_QUERIES=1` requires `AIR_PRIMARY_SKY_QUERIES=1`; all three flags1
enable the shared local composer for four explicitly clear dry profiles ONLY.
Solar+sky without local uses the preceding11stage composer. Existing sky/local
combination remains rejected without explicit solar flag. Isolated --out-dir is
required; ordinary generated output cannot be replaced. These are EXPORT flags,
not permission to copy candidates into the normal bank or native runtime toggles.
Defaults/stock cloudy bytes and ordinary generated mtimes remain unchanged.
Actual exported WGSL equals the shared factory;60new modules pass Naga across
four local profiles. Native window/game selection is not activated or validated.

## Actual Evidence

One owned GPU child at a time,300s deadline, Chrome left open. Controlled local
13x7 runs test22cases with line capability and22without:33correct cases preserve
EVERY RGB F32 word,11unfinished/invalid cases report errors. Includes hard/soft/
analytic modes, real body-color witness, triangle-BVH character blocker, eight
emitter contribution, disabled lights/shadows and missing producer/body/character.
These are controlled synthetic primary hits, not game/full-relief performance.

Actual Earth/ETOPO/house/floor primary plus complete tiled Direct owner:16outputs
match every retained canonical F16 word. Nine omitted-stage controls reject:
surface gather/body/color each3382records; local gather/body/character/reducer/
color each12281; sky resolve1/1actual first-tile sky miss (frame has8overall).
GPU errors zero. Full child3504 exit0/51.804s; local children16336/24452 exit0.
Earlier full3816 exit1 exposed missing shared-error propagation. First micro
34096 exit1 occurred BEFORE GPU admission because unpruned source was passed
to the sky transform; use pruned source for this composed path. Rejected owner/
error receipts are retained, not relabeled successes. Early local-only passes
before the invalid-root race repair are not the final source qualification.

Final full compile observations: shared body11.806s (other three IDs cache hits),
local producer121ms/character66ms/reducer14ms/color35ms; solar visibility22.545s
still heavy, primary trace13.698s. No controlled cold-cache ratio or whole-game
startup measurement. Current fresh nvidia-smi after the owned job:70%GPU,
1080MHz/P3/2083MiB; Windows counter separately sampled Chrome31816 3D28.69%.
These different sample intervals are NOT interchangeable utilization numbers.
Chrome process identity was rechecked; it was not closed. No isolated FPS claim.

Reproduce with `tools/direct-local-query-bounded.mjs` lit-packed/unlit-packed,
and `tools/direct-solar-query-bounded.mjs ... local-combined` for the full owner.
`tools/pack-direct-local-evidence.mjs` authenticates full packets/output/states,
body-cache reuse and both controlled RGB suites. Archive24053191B:
`docs/evidence/direct-local-composition-20261110/qualification.zip`,
SHA256b953b510fa8f4beb6239fa94bf24ec901c427f301625ffe82f1f5bef9cbb47ce.
Current full and controlled WGSL matches executed modules; reauthenticated fake
completion still rejects. No actor/post/presentation acceptance follows.

Independent Huygens source/tests9pass, all15Naga modules; one read/write binding
test assertion corrected and rerun. Noether native exporter3pass/60Naga modules;
both workers CLOSED. Final focused local/evidence12pass and historical/native
regressions17pass. Full root6353tests/6315pass/38skip/zero fail313.15s, session
48231 terminal exit0; `.air-agents/direct-local-composition-full-tests-20261110.log`.
Assembly/name check passes, not a driver compile or game performance result.
Offline gl-native check passed15.61s/58existing warnings, session29258 terminal
exit0. Active default native exports checked, not composed native-window use.

No browser build overwrote the selected LAN distribution; no production deploy.
Game/native defaults remain OFF. Next priority is the remaining solar-visibility
closure and complete frame/memory acceptance, not more disconnected lighting
approximations. All earlier goal requirements remain required.
