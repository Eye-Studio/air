# Selective Sky Root Release

## Source And Acceptance Boundary
Main13b7537187e0739e59406910f97b3556c3722e71 is a fast-forward child of
6450a771f7b74239463acfe0f3a058447d5d2e0b. Its ONLY runtime source changes are
`shaders/webgpu/ray-sky.js` (reuse the exact existing body root) and the matching
one-line cooperative extraction anchor. No RHI/host/ABI/settings/assets or
branch-only any-hit/LUT/certificate/cooperative candidate activation is included.
Tests and knowledge accompany the change; private story/outputs remain excluded.
The full goal is NOT complete; demo scope stays a priority, not a replacement.

The local working-tree pair measured56.229888->42.467328ms total GPU (24.48%),
static scene ROI identical, with actual game readiness/errors captured separately
in docs/sky-body-query-reuse-2026-10-29.md. That tree has unrelated inactive
work and a branch-only solar policy. The percentage is therefore a LOCAL bounded
GPU observation, NOT a public FPS/native/universal-view claim.

## Clean Tree Checks Actually Executed
- Materialized the exact alternate-index release tree into an isolated source
  snapshot; no source edits or dependency installation in that snapshot.
- Full clean suite2267PASS/19skip/2286total,0fail,47.237s. Fewer tests than the
  work branch because rejected/diagnostic candidate files were NOT promoted.
- Actual clean shared Direct/Glass/Specular/Atmosphere plus both numeric modules
  passed Naga; focused5testsPASS. Normal Pro pass assembly also passes, separately.
- Actual GPU with the CLEAN tree's canonical atmosphere/sky:38cases/152bit-equal
  channels/36fewer view-root queries/errors[]; missing-clip control FAILS. Raw
  `evidence/sky-body-reuse-2026-10-29/clean-gpu-{pass,omit}.txt`. External geometry/
  shell/shadow inputs are controlled; this is not whole-game/terrain/FPS proof.
- Clean production build101.3s PASS, explicit revision13b75371/dirty=false:
  app.ade99eb2a3.js, character.e0bea88ca2.js, styles.be87a848e6.css.
- Initial snapshot-only whole-assets junction failed the native realpath guard;
  preserved the guard and materialized tracked assets. Initial build lacked the
  ignored generated physics package, then Windows refused copying prepared-data
  junctions. Source is unchanged: copied the existing package (physics_wasm has
  no main/work-branch source diff), physically materialized prepared data, and
  reran normal npm build successfully. No protection/permission was weakened.

Only the existing HTTPS4173 server remains. Its dist was safely renamed to a
workspace backup, and the clean built dist moved into place; no extra server,
browser tab, native app or terminal window was created. Assets were not moved
or removed from their permanent source. Reproducible transient receipt/index:
`.air-agents/sky-root-release.json` and `sky-root-release.index`.

## Delivery
The accepted source revision was pushed to main. Deploy40817893763 was observed
IN_PROGRESS after dispatch: https://github.com/Eye-Studio/air/actions/runs/40817893763.
Public artifact/data/runtime verification remains pending; main push is NOT
proof that airengine.tech has updated. Previous accepted public6450a771 remains
the rollback/reference until this run succeeds and the exact HTTPS revision is
checked. No manual Telegram test/repeated deployment was sent.

Ordinary public Earth startup/image/menu return, actual public frame cost and
other views/native remain separate open gates. NVIDIA full compilation still
takes minutes; do not call that problem solved by the GPU-time improvement.
