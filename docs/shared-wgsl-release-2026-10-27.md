# Shared WGSL Release Scope

This release candidate is based on main75e6bb67 and selects only the generic
WGSL owner, explicit browser/native/fixture load order, six simple compute-pass
closures, compatibility aliases and their tests. It does NOT enable global
terrain by default, alter terrain root math, introduce camera relief residency
or change atmosphere integration. Those are separate development-branch gates.

`EngineWgslModuleSelector` owns generic syntax/closure operations independently
from glass. Existing glass helper exports retain identity aliases. The six
simple compute passes select reachable functions after full assembly, retaining
exact needed bodies/resource declarations. Multi-entry monolithic and raw
continuation-builder inputs stay complete; generated transport stages already
use closure selection. Diagnostic pruneStageFunctions=false remains available.

Source tests must run against THIS exported candidate, not only the broader
development branch. Build uses the exact candidate revision, the same unchanged
package/physics inputs, and SHA-verified permanent geographic packs. Exported
assets/node dependencies/generated physics are locally linked, not redownloaded
or treated as disposable cache. No existing worktree/index resets are needed.

Verification gates are candidate Node suite, shared Naga/build, exact local
HTTPS package identity, ordinary browser image/errors, then main promotion,
the corresponding existing CI run and exact public HTTPS identity. Source size
and warmup readiness are NOT whole-frame FPS or cold-cache speedup evidence.
Publication of this scoped refactor does not complete planetary geography or
any other original engine/game/water/native/XR requirement.
