# Rocket Main Atmosphere Witness (2026-11-19)

Independent CURRENT-main regression witness for Rocket `pro-atmosphere`,
separate from any failed shader candidate. Tools-only; no runtime source patch,
no commit/merge, no browser tab/server/security/profiler/deploy.

## Verdict

**Prepare artifact is runnable on main.** Full Rocket RHI frame timing remains
**blocked** because this tree lacks `tools/rocket-rhi-frame-gpu.mjs` (present
only on the read-only donor under
`C:/Users/f-sai/.codex/worktrees/packed-light-shadow-release/gl/tools`).
Historical canonical-ground **348.454912 ms** (`docs/rocket-canonical-ground-profile-2026-11-15.md`)
is **not** a current capture and is not remeasured here. Browser **3FPS** remains
**OPEN**.

## Artifact

| File | Role |
| --- | --- |
| `tools/rocket-main-atmosphere-witness.mjs` | Standalone harness |
| Prepare mode | Pins revision/source/pose/settings; assembles production `atmosphereMain` |
| GPU mode | Opt-in isolated `pro-atmosphere` timestamp-query pass (coordinator only) |

```text
node tools/rocket-main-atmosphere-witness.mjs prepare .air-agents/rocket-main-atmosphere-witness-prepare

# After coordinator approval only:
AIR_ROCKET_MAIN_ATMOSPHERE_WITNESS_GPU=1 node tools/rocket-main-atmosphere-witness.mjs gpu <dawn.mjs> <abs-out>
```

## Recorded CURRENT settings (authored pin)

- Scene intent: Rocket pad / Earth (`rocketMission`), Sun0/ground elevation 0°.
- Resolution pin: 512×320; FOV 70; atmosphere ON; auto-exposure off.
- Assembly flags from main `env/browser/app.js` Rocket path: `worldGeometry`,
  `orbitalGeometry`, `lineLighting`, `globalRelief`, dry `primaryWater=false`,
  `cooperativeAtmosphere=false`, `atmosphereQueryBudget=0`.
- Site: `ROCKET_SITE` + 1.7 m clearance pose metadata (authored, not tab state).
- Worktree HEAD at prepare run: `ef8e472937b082bd82343fcb1c68e94ab99956ed`
  (harness re-reads live revision on each run).
- Assembled production `atmosphere.wgsl` SHA256:
  `d6e5801e03021e57af5f066677a760279522e3d8d2e3c31efd194110460be075`
  (written under `.air-agents/rocket-main-atmosphere-witness-prepare/`).

## Evidence levels

| Level | Status |
| --- | --- |
| Source | **PASS** — prepare assembled `atmosphereMain`, pinned sources |
| Compile / GPU pass | OPEN until coordinator-approved `gpu` mode runs |
| Full Rocket RHI / ABBAAB | **BLOCKED** — missing `tools/rocket-rhi-frame-gpu.mjs` on main |
| Visual / HDR parity | Not claimed |
| Measured full-frame / browser FPS / 3FPS | Not claimed; OPEN |

## Donor inspection (read-only)

Donor `rocket-rhi-frame-gpu.mjs` owns full Rocket pad fixture, readiness,
profile pass labels (`RocketCapture/steady/pro-atmosphere`), and Nsight hooks.
This witness deliberately does **not** copy that owner into main. Isolated pass
timing uses main `loadRayTransport` + `buildRayPassWGSL(..., 'atmosphere')` +
Pro atmosphere contracts from `rhi/webgpu-pro-pipelines.js`.

## Limits / unresolved gates

1. No long GPU run executed in this assignment (coordinator gate).
2. GPU mode, if approved, times a **synthetic G-buffer** dispatch of production
   `atmosphereMain` only — not resident terrain packet, Direct/Specular graph,
   or ordinary pad residency.
3. Live public Rocket sample notes in `docs/agent-status.md` (preview/RAF) are
   scheduling observations, not this witness’s pass timing.
4. Do not compare a future pass median to historical 348 ms as equivalence.
5. Prepare smoke on this worktree completed in ~1.1s (`mode=prepare`,
   `fullRocketRhiFrameBlocked=true`). GPU mode not started.
