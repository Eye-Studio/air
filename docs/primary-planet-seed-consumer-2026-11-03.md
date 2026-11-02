# Primary Planet Seed Shader Consumer

## Shared Source

`shaders/webgpu/primary-planet-seed.mjs` transforms the assembled full-relief
Trace before shared stage pruning. `ray-pass-manifest.js` accepts the explicit
boolean `primaryPlanetSeed` only for canonical world/relief Trace, never for
secondary passes or the universal mesh aggregate. Omitted/false remains exact
canonical output. Browser `modules.mjs` registers this same shared generator;
native/other callers can use its exported registration, with no forked WGSL.

The generator leaves every canonical function unchanged except `traceMain`.
Two primary-only scene clones replace just the gravity-body candidate. The
clones preserve object/character/ring competition, materials, water and
bodyDistance, then call the unchanged `storePrimaryHit` G-buffer writer.
Stage pruning removes the now-unused canonical scene wrappers; it does not
duplicate the scene work at runtime.

The sampled `rgba32float` seed is group2/binding0. Only its positive finite
metric distance is authoritative. Raster normals are not used: canonical
`globalReliefNormal` reconstructs source normals. The exact canonical local
terrain competition tail remains in the helper. Disabled relief, incompatible
dimensions, out-of-range pixels, invalid/uncovered distance, poisoned normal
components or local-footprint masking execute `intersectGravityBodyHit`.
Unknown is never interpreted as certified sky.

The whole new resource group must be unoccupied. Equivalent attribute order,
whitespace or expressions cannot silently alias it; unsupported group syntax
rejects. Generated identifiers must not already exist. This is a controlled
canonical-source transformer, not a general WGSL parser or security boundary.

## Evidence

Herschel independently authored25tests and found two real generator defects:
alternate attribute spelling and generated-name collision. Both are fixed.
Coordinator added manifest/registration/expression tests; final28PASS, including
the existing Naga executable parsing and validating canonical, transformed and
manifest-pruned complete Trace modules. No Cargo build or GPU execution.

For maxSpheres32/world+globalRelief/full/water/cloudsOFF, final pruned sources:

| Source | Bytes | SHA-256 |
| --- | ---: | --- |
| Canonical | 94392 | 6ac924e6451b4f349528731b8678341ab5fb4c6ef0811ff0c2d225e2c75d32f5 |
| Seeded | 95719 | da5ba01d1f8df42b4f4534bc3a5f16f458e3d9cfc965ad81dc9d65c8c5a63858 |

These sizes/hashes and Naga validation prove neither driver compilation time nor
image equality/performance. `node native/tools/validate-pro-passes.mjs` also
passed all ordinary pass assembly/unresolved-name checks (not GPU compilation).

Final full suite with the existing Naga executable explicitly enabled:
3,702 tests, 3,670 passed, 32 skipped, zero failures in48.609seconds.
The lower skip count versus the preceding run reflects enabling existing
optional Naga checks, not deleting tests or relaxing acceptance.

```text
node --test tests/primary-planet-seed.test.mjs
node native/tools/validate-pro-passes.mjs
npm test
```

Set AIR_WGSL_VALIDATOR to an existing wgsl-validate executable for explicit
Naga execution; otherwise that optional test reports its actual skip status.

## Remaining Integration

There is no RHI texture/layout/dispatch consumer or game default yet. The host
must allocate seed+reverse-Z depth targets, atomically upload the complete
worker cover, match source/radius/body-relative camera/basis/FOV/viewport/jitter
for every eye, encode before Trace, and safely retire GPU resources. It must
clear UNKNOWN and retain complete canonical fallback on every invalid state.
Reset temporal history when selection changes. Do not admit selected geometry
to universal secondary ray queries. Then run actual game image/HDR/full-frame
performance gates before any default/public promotion.
