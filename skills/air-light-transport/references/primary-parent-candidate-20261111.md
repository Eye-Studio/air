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

Native files and activation remain unchanged; no primary native parity claimed.
Primary first-root/numeric controls, full-frame image/console/GPU validation,
matched actual Rocket horizon/down costs, compile cost and Metal remain open.
Coordinator owns instrumentation/GPU qualification. No browser, GPU, full build,
commit or push was performed for this candidate. Historical Expand/Solar evidence
does not qualify this new primary caller. This is not point/fine-domain routing
or the parent-height reuse suggestion from the preceding read-only audit.
