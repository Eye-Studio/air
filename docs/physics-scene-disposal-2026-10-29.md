# Physics Scene Disposal

## Implementation And Invariants

`engine/physics/engine.js::dispose` permanently closes the facade, invalidates
world generation and retires both active and staged/committed/rolled-back
transaction ownership exactly once. A staging cleanup failure cannot prevent
the active adapter's finally cleanup. Jolt module/body and WASM memory/view/
step references are cleared. Closed mutation/stepping rejects; status is
inactive/none and imports requested after closure return false.

`loadJolt` and `bootWasm` recheck lifetime after each await. Closed imports do
not invoke the factory; a late factory cannot publish an adapter/memory. A
reentrant close during adapter construction destroys the unpublished adapter.
Late errors do not replace closed state with fallback/error state. Shared
module imports themselves are not cancellable and are not claimed unloaded.

`env/browser/app.js` detaches physics immediately on menu exit and registers
its retirement in the existing menu close barrier. Existing RHI/audio/stream
ownership remains. Scene initialization checks closure after terrain/Jolt
awaits, suppresses late status publication and destroys a regional stream
created after exit instead of installing it.

This is a prerequisite for safe reentrant scene hosting and document-local
pipeline reuse, NOT that completed host/cache integration. Input listeners,
RAF/timer cancellation and document navigation still need their separate work.
No physics equations, timestep, collision geometry, shaders or video settings
changed. Full original goal and demo performance requirements remain open.

## Executed Checks

- 21focused tests pass: idempotent closure, all transaction states, failure
  cleanup, import/factory races, reentrant adapter creation, late WASM memory,
  host retirement barrier and late terrain/Jolt publication controls.
- Actual pinned Jolt WASM adapter creates a live sphere world, facade disposal
  leaves zero sphere/static body IDs, and a second facade creates/retires a
  fresh world successfully. This is real solver ownership, not a GPU image.
- Full worktree Node suite2394PASS/33skip/2427total,0fail,52.780s.

Reproduce: `node --test tests/physics-disposal.test.mjs tests/physics-world-generation.test.mjs tests/ground-scene-teardown.test.mjs`.
Clean selective source/build and ordinary browser/menu/public acceptance are
tracked separately; these test results alone do not prove release delivery,
game startup acceleration, native parity or FPS.

Selective candidate194d2eabf737c31ae4b88a867848b0fa3697dd68 is a child of
public5e765b6e. Only engine/physics/engine.js and scoped app lifetime hunks
change runtime; seven reviewed paths total, no pipeline-cache prototype,
shader/RHI/native/private WIP. Normal HEAD/index preserved by alternate index.
Reused clean export source verified1982nonasset blobs before and1985after
against Git or CRLF-only normalization. Existing prepared assets/pkg/deps
reused. Clean candidate Node suite2290PASS/21skip/2311total,0fail,50.128s.
Build and ordinary runtime acceptance remain pending their actual completion.

Clean build completed95.2s PASS: revision194d2eab/dirty=false,
app.32de9c0596.js/character.e0bea88ca2.js/styles.be87a848e6.css. Existing4173
serves that exact clean artifact after verified contained dist moves. Offline
gl-native Cargo check7.24s PASS/52existing warnings, generated active Naga
checks included; no native application or native gameplay parity claim.

Ordinary local Lab reached demanded stage readiness, actual astronaut/room
image and empty error log. Normal menu return, actual menu re-entry, early
exit during second startup, and subsequent landing navigation all completed
with errors[]. This is scene-lifetime smoke evidence, not foreground FPS or
all-scene visual acceptance. All local compilers and build/test jobs terminal.

Candidate194d2eab was pushed fast-forward to main. Deploy40864234453 is the
specific live CI run; public exact delivery and ordinary runtime acceptance
remain PENDING its completion. Last public verified artifact is5e765b6e.
Do not equate a main push with completed deployment or rerun/send Telegram tests.

Final delivery: Deploy40864234453 completed SUCCESS for194d2eab. Exact public
HTTPS metadata dirty=false, HTML references and all three bundle SHA256
filename prefixes verified; public app.3eb01ddd3b.js. Raw public-delivery.json.
Ordinary PUBLIC Lab reached demanded stages (including final atmosphere),
actual image/errors[] and normal menu return/errors[] in the same tab. Retained
public-lab.* / public-menu-errors.json. Public/live accepted revision is now
194d2eab, not5e. This is lifetime/release smoke acceptance, not FPS/cold-start
improvement or native gameplay parity. All jobs terminal; public menu left open.
