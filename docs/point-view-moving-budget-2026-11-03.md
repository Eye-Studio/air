# Moving-View Preparation Budget

Successor to `point-seed-live-integration-2026-11-03.md`. Previous turn PROGRESS:
actual live-source integration and a fixed-pose whole-GPU cost gate. That gate
is closed; this work addresses a different measured moving-view CPU expense.

## Problem And Changes

A bounded CPU sweep of the archived actual23N/0E point packet found changed
views taking6-11ms to prepare, including views with zero qualified pixels.
Source indexing was already reused; repeatedly splitting unhelpful direction
bundles was the new cost, not another per-frame source scan.

`engine/terrain/point-view-qualification.mjs` now marks only proven terminal
fallbacks `subdivide:false`: camera not outside the pure point field (independent
of direction), or interval LOWER radial rate >= -minimumDecrease. In the latter
case every ray fails this method's inward requirement. Mixed bundles remain
splittable. The planner stops only for explicit false; missing, null, zero and
generic fallback metadata preserve the previous behavior.

The private live consumer in `rhi/primary-point-seed-resource.mjs` also bounds
optional acceleration preparation to16leaves, still at depth3. Each quadtree
split increases frontier leaves by3, allowing at most5splits/21inspections.
This can reduce acceleration coverage, NOT terrain resolution or visibility:
UNKNOWN pixels still execute canonical Trace. All five AA phases remain on.

Frozen per-view `planMetrics` track preparation count, last/max CPU milliseconds,
qualified pixels, inspections and the CURRENT source's index-build count.
`rhi/webgpu.js` attaches these scalars to the corresponding submitted diagnostic
view, rather than attributing a later host snapshot to an older frame. Matching
views do not update preparation time/count; these are not per-frame GPU times.

## CPU Evidence

`node tools/point-view-preparation-cost.mjs <report.json>` alternates16/64leaf
policies within each pose, five explicit warmup rounds and16retained rounds.
It changes camera position every round. Source built once,504views created and
closed, no active views left. Source payload1,249,412B; observed source build
14.684ms is a one-off Node observation, not browser startup or steady frame time.

| Position / Pitch From Nadir | 64 Leaves Median ms | 16 Leaves Median ms | 16-Leaf Qualified Pixels |
| --- | ---: | ---: | ---: |
| x0 / 0 degrees | .967 | .926 | 440492 |
| x0 / 30 degrees | 5.946 | 2.832 | 275800 |
| x0 / 60 degrees | 5.570 | 1.709 | 0 |
| x7500 / 30 degrees | 7.587 | 2.817 | 165480 |
| x20000 / 0 degrees | .021 | .021 | 0 |

The last pose is now one terminal inspection for both policies; the prior
unpruned planner would subdivide the camera-independent fallback. Across this
profile matrix the16leaf policy uses <=21inspections, observed retained median
<=3.071ms and p95<=3.504ms. These are Node CPU observations, NOT browser frame
times, universal worst-case guarantees or FPS. Reduced coverage deliberately
trades CPU preparation for canonical GPU work; broad net cost remains a gate.

Independent Codex Huygens tests15camera cases against an exhaustive wrapper
which removes only terminal metadata: every previously qualified pixel survives
terminal pruning; five all-invalid cases save inspections and32mixed fallback
leaves remain splittable. This proof concerns terminal pruning, not a claim
that16/64leaf acceleration masks are identical. Odd79x57 packets also checked.
Runtime resource regression checks the16leaf/21inspection cap and UNKNOWN
fallback separately. Independent source review found no further concrete defect.

## Browser Evidence

Same Chrome3/tab1570324723 and HTTPS4173 private path, no new server/window.
Source stage app76380232b9/module d9edbd18c5/worker b98aa7eba3. Shader bytes are
unchanged e00898d0; the completed unchanged headless GPU gate was not replayed.

- Baseline4000m: live-point-1 admitted, all440492body hits,5inspections,
  preparationCount2/last2.8ms/max5.8ms/current-source indexBuilds1.
- Moved4050m: same live-point-1/index1, preparationCount3/last3.5ms,
  all440492body hits. The next unchanged-view capture retains count3/time3.5ms.
- Moved to23N/.2E/4050m (~20.5km east): actual camera point residency publishes
  packetv4 with no source error. The v3-only accelerator reports admitted=false,
  no current index/plan. Canonical Trace still produces440492body hits,
  miss0/UNKNOWN0; this is a fallback test, NOT v4 acceleration acceptance.
- Returned to23N/0E/4000m: v3 publishes live-point-2, preparationCount9,
  last3.7ms/indexBuilds1/5inspections, admitted with all440492body hits and
  UNKNOWN0. The former generation is not reused as a stale geometry authority.

Raw submitted views, CPU profile and source residency snapshots are under
`docs/evidence/point-view-moving-budget-2026-11-03/`. Browser observations are
discrete pose changes, not continuous-motion FPS or final HDR equivalence.
The hidden boot text remains in the DOM after loading; use the visible AX tree
or actual ready state, not hidden loader text, when deciding whether UI is usable.

Full Node with explicit Naga:3878total/3846PASS/32skip/0fail48.358s. No WGSL or
native implementation changed. NVIDIA lighting/reflection compilation remains
slow; this patch does not claim to fix it. Native shared preparation and clean
release integration/public promotion remain open; never whole-merge this older
research branch into main. origin/main revalidated at2fa452b67 this turn.
