# Character Raster Pose Snapshots

Selected worktree: perf-web-release, base560c36fd. Primary runtime is not changed.
This eliminates repeated interleaving/upload for multiple eyes of one posed mesh;
it is not GPU skinning, a shader change, or a reduced shadow silhouette.

## Method And Invariants

`engine/character/index.js` issues a fresh object `vertexUploadToken` after
skinning and after presented-history commit/reset. Both draw-state APIs expose
the same token for the current positions/normals/UV/previous-position snapshot.
Changing eye matrices does not change these vertex inputs.
`rhi/character-pass.js` caches only within one RHI frame/encoder, checks input
references/remap/count, and uploads each explicit token once. Unstamped callers
always get a fresh snapshot. Mutable array identity alone is never sufficient.
Different snapshots use distinct pooled GPU vertex buffers: queue writes before
submission cannot overwrite vertices already referenced by an earlier draw.
Uniform buffers remain independent per draw/eye. Pool/cache reset on mesh
replacement; pooled resources are retired on replacement and disposal.
The producer must replace the token whenever any vertex input mutates. Mesh
replacement retains the existing load-time/no-live-encoder precondition.

All interleaved values, remapping, previous-pose semantics, winding, depth,
materials and full ray/BVH geometry are unchanged. A repeated stereo draw now
has one vertex write instead of two; this is an API/data-volume reduction,
not a proven FPS improvement. Buffers are reused across submitted frames.

## Evidence And Limits

`node --test tests/character-vertex-staging.test.mjs`:2 PASS, actual mocked draw
execution checks stereo upload reuse, distinct pose/unstamped buffers, new-frame
refresh, remap change, previous-position fallback, signed zero and pool cleanup.
Producer mutation wiring is a source assertion, not an animated GPU readback.
Full suite961 PASS and production build PASS. No shader code changed.
Cursor review91a99241 completed exit0 in106.404s, no findings/edits/violations.
Worker could not execute hash commands; coordinator independently compared both
worker files with selected source and confirmed exact SHA256 agreement:
index F2B302021618E7732E382A9FE381C13A263A1AF4AD3D373CD953332882BE784D;
pass498EEE9707A618CCC71B6A83920C8594A0B87369A897DDE8CC29684CBF7DA363.

Existing IAB2/tab19 Lake, GPUrefit opt-in, normal full groups BEFORE reload:
GPU15.14ms/p9516.45, CPU6.70/p9511.15,n120; direct5.14, atmosphere5.31ms.
This identifies dominant GPU work; core-only startup is NOT full-scene capacity.
New loaded bundles app2f6453a5b9/character2dda4ec1ae (dirty560c build).
ALL groups ready16:14:35.027Z, available errors[]. Actual stereo55 Running and
Running jump preview, black visor/exterior, and mono90 Auto/free-hide/ball-return
inspected in the same tab. Stereo GPU19.40/p9519.99ms,n120; atmosphere7.86ms.
Returned mono GPU17.43/p9517.90,CPU6.55/p957.71,n120. These are DIFFERENT
camera/FOV/animation/time from before and are NOT causal speedups. Preview is
not gameplay collision/jump acceptance. Dark shore/water outline artifacts
remain; this check does not certify all lighting, temporal motion or optics.
Evidence: primary `.air-agents/evidence/character-vertex-snapshots-20261010/`.
No public deployment; no M4, native, matched A/B or100Hz claim.

Full GPU skinning still needs exact foot-support reduction, headlamp anchors,
full BVH and raster consumers, and previous pose advanced only on presentation.
The audited legacy bind-normal transform includes translation; changing that
math during an optimization is not parity. Avoid a disconnected compute demo.
