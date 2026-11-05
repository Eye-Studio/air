# Adaptive Atmosphere: Actual View Status

## Scope

`env/browser/app.js::updateAdaptiveAtmosphereStatus` exposes the existing
`rhi.getAerialFieldStatus()` without compiling, publishing or retrying anything.
`index.html#adaptiveAtmosphereStatus` is a polite status next to the setting;
`engine/settings-locale.js` supplies Russian and English messages. The scene
frame and scene-owned language event update text only when it changes.

Published/prepared pipelines do not imply that the current view uses the field.
The active message requires BOTH `automatic.active` and `selection.active`.
An unsuitable view uses the existing canonical fallback; its eligibility and
quality/cost policy are unchanged. Preparation, waiting, off, unavailable scene
and latched failure are distinct. The error title clears on recovery. The
existing explicit checkbox retry remains the only retry path.

No WGSL, dispatch, bindings, rendering settings or native implementation changed.
This is not an Earth FPS fix or a shader-compilation speedup.

## Investigation

Independent Codex source review did not find duplicated primary sky integration.
Trace stores geometry. Direct's primary MISS branch evaluates sky; Atmosphere
integrates positive non-ring surface segments. The deferred alternative moves
MISS evaluation to Atmosphere rather than doing both. Surface ambient and
secondary reflected sky evaluations are separate lighting work.

Actual main-derived Earth in existing Chrome tab 1570325110 completed core and
reflections, then switched from `pro-atmosphere` to `aerial-field-produce` plus
`aerial-field-resolve`. The adaptive checkbox was checked, clouds unchecked.
Thus the observed scalar pass during startup was not proof of failed reuse.
One rolling full-ready observation: GPU 34.60 ms, Specular 13.70 ms, field
produce 6.62 ms and resolve 3.08 ms. These are NOT a matched benchmark or a
claim of improvement; time, clock state and compilation overlap were uncontrolled.
The scene was returned to menu, errors empty. Existing native/HTTPS unchanged.

## Verification

`tests/adaptive-atmosphere-status.test.mjs` executes the actual source function
with the real locale registry: published-but-ineligible, actual active, pending
publication, preparation, latched falsey failures, scene/rocket exclusions,
absent RHI/element/API, RU/EN changes, unchanged DOM writes and no compiler calls.
The teardown VM fixture includes the new actual function, not a stub.
The first full run exposed that fixture dependency; it was repaired without
weakening production or teardown assertions. Runtime and final suite results
are recorded below.

Research full suite: 3548 tests, 3493 pass, 55 skip, zero failures (120.989 s).
Clean-main full suite: 2989 tests, 2955 pass, 34 skip, zero failures (99.874 s).
Both web builds passed; main build 260.2 s, app `7a4ccc82dc`, character
`4a2db084e1`, CSS `be87a848e6`. No Rust/WGSL changes: native compile was not rerun
for this UI-only patch. Existing previous native result is not new validation.

Actual research-built Earth completed core/reflections and >11000 observed scene
frames. RU preparing -> EN active -> off -> active -> ready/fallback (atmosphere
disabled) -> active -> RU active all observed through ordinary UI. Both checkboxes
and Russian language were restored, console errors empty, then returned to menu.
VM tests cover error states; no real compiler failure was induced. This does
not verify every camera pose, whole-planet quality, native UI, mobile or VR.

The clean-main build was then loaded through the SAME tab at
`/ground/tests/adaptive-atmosphere-main-20261105-v1/`. Actual preparing -> active,
off -> active, ready/fallback -> active, EN -> RU all passed; core and reflections
ready, console errors empty. Restored both atmosphere checkboxes ON and Russian,
returned to menu. No new tab/server/native instance or security setting change.
The long running compiler was allowed to finish, never restarted on timeout.

## Public Delivery

Runtime `a356c99f7b8a68976354827a770a335b560309c8`: deployment41961730568
SUCCESS. Independent HTTPS verifier passed exact revision/clean manifest,
HTML/five bundle contents/four declared UI asset hashes. Public app
`0bcb328ec5`, character `4a2db084e1`, CSS `be87a848e6`. CI obfuscation differs
from local build; matching exact bundle names across builds is not expected.
Same Chrome tab public Menu -> Settings -> Light/atmosphere shows the Russian
status; errors empty, returned Menu. This is menu/delivery smoke, NOT public
Earth GPU/FPS acceptance. Receipt:
`docs/evidence/adaptive-atmosphere-status-delivery-20261105.json`.
No workflow retry, extra Telegram card, server/native restart or security change.
