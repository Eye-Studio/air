# Primary Parent Directional Candidate

Isolated worktree `.air-agents/rocket-primary-parent-candidate-20261111`, based
on main `a6a4c2c6e`. This is not a main-tree integration or released feature.

The original primary trace lacks `parentERPDirectionalTrace`; Expand/Solar
already use the parent transform. `primaryParentDirectionalBounds` defaults
to false in browser RHI/pro-pipelines and requires an explicit clear, dry,
world/global, single-point-v3 graph when true. Invalid active profiles, cloud
demand and incompatible relief-source transitions reject, not substitute data.

`shaders/webgpu/ray-relief-directional.js` exposes its existing
`applyParentERPDirectionalSource` unchanged. `ray-pass-manifest.js` invokes it
only for trace, before pruning, source specialization and point-sample fusion.
No new formula, field, iteration budget, root termination, water/cloud fallback,
binding, format, unit, pass dependency, resource or dispatch is introduced.
The existing helper's numerical margins are not a new portable certificate.

Source-graph tests compare OFF against the pinned main manifest across every
active pass and all four transport graphs. ON changes trace only. Pruned and
unpruned, fused and unfused trace equal explicit application of the original
transform chain; the helper text matches the historical Solar transform.
`traceMain` is unchanged. Strict boolean/profile and RHI forwarding/transition
checks use actual source generation and a fake device, not GPU execution.

Reproduction (focused source/host tests, no full build):

```text
node --test tests/primary-parent-directional.test.mjs tests/global-support-host.test.mjs tests/point-sample-fusion-bank.test.mjs tests/line-light-capability.test.mjs tests/solar-parent-release.test.mjs tests/relief-directional-shared.test.mjs
git diff --check
```

Final focused run: 54 pass, 0 fail, 2 optional Naga checks skipped (validator
unavailable), 4.276 seconds. Diff whitespace check passed.

The source-worker checks above preceded coordinator GPU execution. Source0fe1cc2d2
then passed8actual Naga modules. Same-device actual RHI ABBAAB84measuredframes per
variant/view gives horizon7.274496->6.160384ms; down/sky nonregress. However5593
displaypixels differ/max70, so the original image gate FAILS and is not relaxed.
Actual scalar32768 QA control on10240sameGPU-generated rays finds7168hits versus
old6652 and candidate7164. Old truncation accounts for516misses; candidate fixes
512 but still misses4 at1024steps. New physical gate also FAILS; no promotion.
All candidate field residuals <=canonical band; this is not analytic first-zero
or all-terrain proof. Incompatible cloud/source transitions still reject when
opted in. Before activation, implement explicit completion/rare continuation,
not a blanket step-limit increase or quality reduction. Native unchanged.

Raw archives and detailed coordinator evidence are tracked on research branch
codex/packed-light-shadow-release under docs/rocket-primary-budget-2026-11-11.md.
No ordinary browser/FPS/Metal acceptance; all owned GPU jobs terminal.
