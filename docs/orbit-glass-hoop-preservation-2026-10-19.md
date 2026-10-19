# Orbital Glass Keeps Opaque Hoops

## Change And Invariants

Shared sources `shaders/webgpu/ray-scene.js` and `ray-shading.js` now separate
glass exclusion from opaque hoop admission. Mode 0 keeps both. Direct scene
mode 1 retains its prior skip-both behavior. Named mode
`ORBITAL_GLASS_ONLY_SKIP=2.0` keeps hoops while excluding the glass surface.
The glass-only `resolveSceneHit` wrapper remaps exactly 1.0 to mode 2;
other values pass through. Current production wrapper callers are exclusively
glass preparation, reflection and glass-leg miss resolution.

Nearest-hit comparisons, hoop/glass materials and classification are unchanged.
Hoops remain opaque `isRing=0`; they cannot recursively enter glass composition.
Continuation preparation provenance, stage ABI and resource scheduling unchanged.
No physics/spawn/mesh/radius/optical coefficient was modified.

## Evidence

Primary focused glass/provenance/routing tests: 18 passed.
Primary default-Jolt/XR native tests: 391 passed, 0 failed, 35 ignored, 24.05s.
Release build and all active generated Naga modules passed; web build passed.
Independent Huygens review found no blocking source-routing finding.

Actual visible Vulkan / RTX 3060 Ti native before/after captures:
- Before: `.air-agents/orbit-ray-metadata-20261019-r1`.
- After: `.air-agents/orbit-hoop-preservation-20261019-r1`.
- Same 640x360 internal, 1280x720 presentation, exposure0.7671, yaw90/pitch0,
  shadows method3, referenceAA off, ordinary edgeAA on. Each240frames,
  120 measured visible/focused; smoke passes and no logged GPU validation errors.
- After executable SHA256
  `00998ee5e53f4f036038289aa92e1014dfb23f3cb4fc90599ce27f5419f3f4fd`.
- ACTUAL uniform readbacks identical:
  `1cf70e1d5854fec58d8b5091d297c2d3afa3eacefd397702647eb2fb51cd6f36`.
- ACTUAL primary/raster hit0 identical:
  `31318ea4720c212e7bcb19919a85a720f3f17a55b8f58ebf80aa3528bd3cd422`.
- Independent near-floor reconstruction unchanged:90014samples, max0.310923mm
  profile residual. See `docs/orbit-gpu-ray-witness-2026-10-19.md` in primary.
- Linear scene RGB differs at4210pixels, max channel delta0.10836458, no nonfinite
  RGB. Final presentation inspected: additional hoop arcs now visible in the
  lower/side glass view. This is a narrowly visible admission correction.
- GPU frame median8.582144 ->8.613888ms; glass6.863872 ->6.898688ms.
  No speedup claimed; blocking-profile wall timing is not ordinary gameplay FPS.

## Isolated Source Checkpoint

Only the two small runtime changes were backported to the clean38ec6bf7 branch.
The clean Hit ABI lacks primary's surfaceId lane; its added regression test
therefore asserts that clean material body exactly, not an overlaid primary file.
`tests/orbital-glass-hoop-visibility.test.mjs` verifies mode/gravity boundaries,
unchanged material/nearest-hit policy, wrapper routing and mutation negatives.
The eight historical reflection projection hashes are retained by undoing only
these exact intentional edits in the oracle; a broad-remap negative is rejected.

Clean `npm test`:1120passed/0failed/2skipped (1122total).
Skips: optional local Naga host unavailable; existing omitted-marker GPU test.
Clean `npm run build` passes. This is not a native rebuild or browser GPU run
of the clean source checkpoint. Its actual runtime evidence above is explicitly
from primary; do not infer whole-source parity from equivalent tiny deltas.
Primary `world-capability-options.test.mjs` has two unrelated old single-header
replacement assumptions failing: an in-memory reversal of this entire tiny patch
reproduces the same1257byte extra projection delta. Those tests were not weakened.

## Remaining Work

This is NOT physical hollow-shell glass completion. Still open: inner125m /
outer125.08m boundary model, near-wall roots below legacy5cm thresholds,
oriented geometric normals, IOR1.5/Fresnel/TIR, actual glass-distance absorption,
opposite-pane and internal-reflection branches, retained intermediate blockers,
and physically separated air/glass path distances. Existing1.035/1.12 refraction,
inside Fresnel cap/transmission/reflection multipliers and diffuse glass shading
remain unchanged. Hoop range/LOD restrictions remain separate.

No website deployment, portable ZIP replacement, M4/browser runtime, or headset
acceptance in this milestone. Public main is not the dirty native source.

