# Liquid Density Contact Reaction (Blocked Displacement)

Checkpoint 2026-10-05. Pure fail-closed WGSL source specialization
(`engine/water/density-contact-source.mjs`) weights glass contact reaction
accumulation for **static density-constraint blocked displacement**. Integrated
in the opt-in production RHI root; not continuum pressure or an `includesPressure` claim.

## Semantics

Static CCD caller: `dt = 1`, gravity `0`, current pose frozen. Motion export
ABI stays the contact-reaction specialization: `@binding(8) contactReaction`,
`limits.z = bitcast(mass / physicalDt)`, `limits.w == 0`. Helper rewrite does
not copy accumulate/publish; `assembleDensityContactReaction` concatenates the
weighted contact helper with `specializeContactMotion`.

Event weight `(1 - tau)` on opposite pseudo delta-v only:

| Site | Impulse scale on `inward` | Velocity kill |
| --- | --- | --- |
| Translating HIT | `remaining * (1 - hit.fraction)` | unchanged `v -= n * inward` |
| Remaining-time near-wall | `dt * (1 - t0)` | unchanged |
| Remaining-time HIT | `dt * (1 - absFraction)` | unchanged |
| Terminal wall/bottom | zero (`tau = 1`) | projection unchanged |
| Tolerance pushouts | never add impulse | geometry only |
| Floor | excluded | velocity-only as before |

## Math

```text
J = m * sum(oppositeDeltaVPseudo * (1 - tau)) / dtPhys
K = m * sum(r × oppositeDeltaVPseudo * (1 - tau)) / dtPhys
```

with `r` relative to the fixed solver origin. Host coefficient in `limits.z` is
`mass/physicalDt`, so exported records match contact J/K packing
(`massCoeff * reactionDeltaVelocity` / moment).

Example (tolerance geometry excluded): proposal `0.015`, wall admissible
`0.032`, start `0.025` → free clearance `0.007`, blocked `0.008`, impulse
magnitude `0.008 * m / dtPhys`.

Marker `// air-density-contact-reaction-v1` exactly once. Factory requires the
original uninstrumented contact source; missing, duplicated, changed anchors,
partial residue, or re-specialization fail closed.

## Acceptance

`node --test tests/liquid-density-contact-source.test.mjs tests/water-fluid-gpu-residency.test.mjs`.

`rhi/liquid-fluid-gpu.mjs` option `densityContactReaction:true` requires
`contactReaction:true`; creates three weighted static pipelines using the
existing eight-storage-port layout. Initial physical CCD and terminal
projection stay unchanged. Each unpaused substep writes immutable normal-f32
`mass/dtPhys` in its private static uniform; all packets are checked before
allocation. Paused static projection uses original uninstrumented pipelines.
Working J/K accumulates across density iterations/substeps inside root rollback,
then shares the existing reduction/immutable capture. Metadata:
`includesDensityConstraint:true`, `includesPressure:false`. Default remains off.

Actual `/tests/liquid-density-contact-gpu.html` passes11GPU cases/errors[]:
eight geometric event witnesses plus real two-particle PBF/root transactions
for momentum balance, pause and rejection. Partial blocking measures
Jx0.0008000001544, Kz-0.000048000009 vs analytic0.0008/-0.000048;
the erroneous whole-proposal0.0015 is rejected. Repeated bottom/wall event
moments, floor exclusion and exact-zero skin reaction pass. Production total
Jx0.000531972968, compared to -m*sum(vx)=0.00053237325; difference4.0028e-7
fits the explicit excluded CCD skin budget4*tol*m/dt+2e-8. This is not arbitrary
tolerance inflation. Actual snapshot/root rejection verifies no leaked impulse.
Evidence `.air-agents/density-contact-gpu-20261005.json`.
Shared assembled source SHA256
`d5933fb61902e3b4101bf2f6a5c6552d0ed7eb6325d823809c847ea5ea3bddce`.
Full1597JS tests pass again/40.260s and web build pass.33host tests additionally
rerun after sharing the f32 physical mass with the initial/terminal phases.
Legacy44GPU transactions pass/errors[];
`.air-agents/density-contact-legacy-gpu-20261005.json`.

Cursor40ed06db read-only derivation review73.081s; Cursor de4cbf95 implemented
three scoped source/test/reference files119.721s/no violations. Coordinator
integrated RHI, actualGPU and physical-momentum/rollback witnesses.
Codex Descartes independently reviewed the integration and found direct encode
coefficient rejection allocated uniforms too early. Shared coefficient validator
now runs before allocations in both APIs; direct-encode regression passes.
Reviewer closed.33host tests rerun after refinement; actualGPU repeated.

Open gates: ordinary scene enablement, native runtime,
pour/puddle/volume/FPS, continuum pressure, and Jolt substep interleaving.
Assembly/Naga success is not GPU or visual validation.
