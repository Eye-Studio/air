# Agent Handoff

## Current Worktree

Use C:/Users/f-sai/.codex/worktrees/rocket-world-release/gl,
branch codex/rocket-world-release-20261025. Primary dev/gl is dirty and preserved.
Previous turn was PROGRESS, not completion. Full goal remains ACTIVE; acceptance
is docs/platform-parity-goal.md, including native parity, water/world, XR,
performance and rocket mission. Do not shrink scope to the shader checkpoint.

## Latest Result

CURRENT CANDIDATE: direct character vertex streams/static UV; read
docs/character-vertex-streams-2026-10-25.md. Removed full CPU interleaving, four
vertex bindings to unchanged WGSL, immutable authored UV uploadonce,25%less
per-draw vertextraffic. Codex Huygens independent5tests + coordinator staticUV
case; closed. Full1287tests1286PASS1SKIP/build pass. Exact authored attribute
bits in Node old/new pass benchmark; CPU packing/mockcpy0.518->0.092ms.
Same-tab fixed Lab A/B/A encode3.90->2.70->3.90ms n120; GPU15.86unchanged,
specular8.06/Direct5.83 dominate. Full-ready normal Lab animated W/Space image/
errors[] checked. Position dedup experiment no win; not shipped. Publication
pending. Do not claim100FPS/M4/native or redo the rejected position cache.

NEW PUBLIC:fd934826 asynchronous GPU character status recovery; read
docs/character-shadow-status-2026-10-25.md. First/250ms4-byte sampler, at most
three retained staging buffers, post-submit map/no render wait/per-frame fence.
GPU rejection/map error latches exact CPU fallback and resets history/UI.
Cursor monitor worker timed_out300.598s/no changes/no retry; coordinator module.
Codex Fermat reviewed35tests, found diagnostic-toggle pending failure race,
fixed+confirmed6recovery tests; closed. Full1281tests1280PASS1SKIP/build pass.
Actual GPU first-status fault/late-after2successful fault/healthy GPU all PASS,
full-ready image/movement/status/errors[] checked. Final appab82a33d4e and
character505c2e6025. CI40170472419 SUCCESS; HTTPS verifier confirmsfd934826,
appd6ccd59265/character505c2e6025. No matched overhead/M4/native claims.
Owned4202 stopped/no listener,4173 preserved. Public ordinary GPU Lab appd6ccd59265
all base passes READY/actualGPU status/image/errors[] accepted; QA CPU restored,
left public menu. Full goal ACTIVE; no live workers.

NEW PUBLIC:552e53f4 character-shadow CPU recovery; read
docs/character-shadow-recovery-2026-10-25.md. Codex Singer found reproducible P1
encoder wedge; independently reviewed fix/50tests/real-owner probes, now closed.
Runtime encode failure discards encoder/timer slot, next RAF exact CPU BVH,
no rigid/motion/history commit; optional startup rejection also CPU, cancellation
still rejects. Actual loopback GPU fault fixture compile+partial-encode PASS,
full-ready image/movement/fallback status/errors[]/Menu accepted. Full1272tests
1271PASS1SKIP/build pass. Public c651c8a0 Earth/Lake GPU full-ready movement/jump,
actualGPU status/errors[] accepted; Lake jumping articulated shadow visible.
GPU shader-status rejection telemetry P2 remains open. CI40169279922 SUCCESS;
HTTPS confirms552e53f4/app10288f7895/characterf2c076e225. Owned4202 stopped,
no listener;4173 preserved. Public ordinary Lab app10288f7895 all base passes
READY/actualGPU status/image/errors[] accepted; resetQA CPU and left public menu.

NEW PUBLIC:c651c8a0 persisted character-shadow CPU/GPU setting; read
docs/character-shadow-settings-2026-10-25.md. CPU stays default, GPU experimental
and applies on next scene entry. Typed RHI capability; browser owns URL override;
actorless Rocket suppresses GPU refit initialization. RU/EN actual-owner status.
Cursor bounded UI worker209.297s/exit0 integrated/reviewed, no live worker.
Full1266tests1265PASS1SKIP, build PASS. Local same-tab Lab GPU->CPU re-entry,
pending-vs-active status, Rocket actorless and full-ready Orbit GPU/errors[]
checked. Orbit HUD28FPS is not a speedup. CI40168109365 build/deploy SUCCESS;
HTTPS verifier confirms revision/app48172e616e/characterf2c076e225. Public normal
menu->GPU->Lab all base passes READY, actualGPU/image/errors[] checked. Reset QA
selectionCPU, left public menu; owned4202 stopped/no listener,4173 preserved.
Visible multi-lobe line-light shadows remain separate, not fixed by this setting.

NEW PUBLIC:23ade966; docs/character-refit-preflight-fusion-2026-10-25.md.
Single complete GPU-refit preflight, same ownership/address/shape/finite/affine/
overflow checks, no shader or default change. Cursor bounded tests completed
101.188s/exit0, reviewed/integrated plus coordinator RHI-call test; no live job.
Full1255tests1254PASS1SKIP/Naga/build pass. Node synthetic65691-vertex preflight
1.50->0.30ms, not whole skin/refit/FPS. Fixed local B/A/B encode4.8-5.0/6.4/4.7ms,
GPU15.86ms unchanged. Public CI40166482944 build/deploy SUCCESS and HTTPS byte
verifier pass; app38fc35cdd8/characterf2c076e225. Ordinary GPU-refit Lab fullready
image/errors[]/W+Space jump pose checked; public GPU13.11/CPU10.00ms unmatched
observation. CPU default remains unchanged. QA4202 server closed;4173 preserved.

PREVIOUS PUBLIC:290454e2 deployed to airengine.tech. Read
docs/public-release-290454-2026-10-25.md. Actions40164956605 build/deploy SUCCESS;
trusted HTTPS revision/bundles/UI assets and four rocket Git-blob hashes match.
Same Chrome tab landing->menu->ordinary Rocket, actual new app89b95e4a97;
thrust1s/cutoff/mesh/texture/WASM accepted, all base reflection/atmosphere READY,
final image/errors[] checked. HUD~70FPS is not matched GPU performance proof.
Only documentation changes after this runtime revision; no duplicate deploy.
Early-exit/new-document/landing checks and independent package audit accepted:
docs/release-52af-readiness-2026-10-25.md. Final1249tests1248PASS1SKIP/Naga/build;
packaged WASM API50/runtime11assertions PASS. Codex Russell closed, no live jobs.

Read docs/direct-compact-scratch-2026-10-25.md. Explicit primaryWater=false
now uses16B Direct scratch (color+visibility); default/water five shader sources
byte-identical to dea6816f. Same five stages/depth1/tile ABI/full shade functions;
host allocates graph stride, retains topology rejection. Full1248tests1247PASS
1SKIP/Naga/build PASS. Real GPU42pixels/168RGBA exact0, five omission controls
rejected, partial tiles/two frames/NaN-poisoned reuse. Fixed Lab A/B/A2 image
and complete120sample timestamps:18.55->15.53->18.55ms GPU; not overall FPS,
CPU~17-19ms remains. Ordinary full-ready Rocket image/no new errors accepted,
GPU16.12ms/Direct5.37ms/HUD~66FPS, app8649377fdb. Long cold compilation persists.
Cursor compact-direct-review-20261025-v1-862731a7 timed_out150.657s, no output/
changes/violations; no paid retry, coordinator checked, no independent-review PASS.
Native not rerun. Full goal still ACTIVE; public promotion is now done above.

Prior checkpoints and source contracts are linked below; do not reread their
chronology by default. Earlier UI policy stop recovered, not a proven app crash.
Glass/specular retain canonical five stages and12/4 disjoint lighting lanes;
water Direct remains816B, all readiness waits for solar before composition.
Stage diagnostics use240 query pairs/slot only with both profiling flags,
normal96 unchanged. Never accept truncated timings or core-only early FPS.

## Next Unmet Gate

Release is now public, do not repeat it or rerun Telegram diagnostics.
Next: publish accepted vertex streams, then target actual GPU specular8.06ms/
Direct5.83ms rather than more CPU preflight/cache micro-edits. Automatic GPU
selection still requires broader adapter/M4 acceptance. Preserve full goal.
Earth/Lake ordinary GPU animation passed on Windows, not M4/native. Do not compile actor
passes in scenes without an actor. CPU skinning~5ms and specular~8ms still cost
too much; world local compilation~10s persists. Avoid more preflight micro-edits
instead of delivering the user-facing performance path. Keep exact silhouettes.
Avoid source re-audits that do not change the next action. Full native/water/
world/XR and rocket stage/mission scope stays in platform-parity-goal.md.
Native renderer remains monolithic and rocket stage art/mission is unfinished.

## Delegation And Ownership

No live workers or paid retries. MCP Cursor can be primary-root-bound; use this tree's
own tools/air-agents.mjs and inspect reported workspace/HEAD.

## References

Rocket menu/runtime: docs/rocket-menu-release-port-2026-10-25.md,
docs/rocket-live-world-2026-10-25.md, docs/rocket-launch-contract.md.
Compiler admission/water capability: docs/pro-compile-admission-and-water-2026-10-25.md.
Leaf ownership candidate: docs/leaf-lighting-dispatch-2026-10-25.md.
Canonical stage splits: docs/split-lighting-stages-2026-10-25.md,
docs/direct-solar-visibility-2026-10-25.md.
Broader implementations/evidence: skills/feature-map.md. Older handoffs remain
in Git history; durable feature documents are authoritative only after recheck.
