# Restore Qualified Atmosphere Admission In Research Source

## Provenance Correction

The current research branch did not contain the atmosphere admission shipped
in main commits50f712030/de51440cd. Its canonical348.455ms Sun0ground atmosphere
measurement therefore cannot be presented as current production performance.
The memo comparison itself remains valid: both roles used that same canonical
source and the candidate lost. Production's admitted horizon cost also remains
unresolved; this source synchronization is not a new speedup or goal closure.

The accepted query-budget builder is copied byte-for-byte from origin/main.
RHI and pipeline options validate0..1e-4, default0. Only dry, noncooperative,
cloud-free finite primary atmosphere is transformed; sky/direct terrain shadows,
sample count, density and geometry remain unchanged. Browser ordinary dry Earth
relief uses the published default1e-4, including Rocket when relief is enabled;
precision QA, water, forced transmission and URL atmosphereQueryBudget=0 opt out.
Native dry-relief profile export uses the same builder. No parallel shader logic.

## Verification

Browser startup/export tests pass. All four builder tests, including selected
canonical/bounded WGSL and numeric positive/mutant modules, pass Naga with the
actual validator; no compiler tests skipped. Pro pass assembly passes separately.
Owned numeric D3D12 child18632 exited0/727.6614ms, no device errors; both the
accepted bound and failing unbounded negative control were executed. This
controlled homogeneous fixture is not real-terrain/full-frame FPS acceptance.

Full-RHI child20188 completed exit0/335612.0466ms, no deadline/kill failure,
errors or diagnostics. All12 same-frame HDR pairs are BYTEEXACT, independently
recomputed from raw bytes. Executed candidate source regenerates exactly from
the shared builder and archived canonical source. Terrain/imagery are resident;
existing fixture checks reject recurring allocation/image uploads.

Sequential current-source frame/atmosphere medians, in ms: Sun0ground
2.883584/.196608, Sun0horizon95.223808/56.098816, Sun10ground27.52512/21.692416.
The previous canonical Sun0ground351.600640ms is a different run, not a paired
speedup estimate. This closes local source compatibility, NOT horizon cost,
browser FPS, native runtime, high-ISO/path/smoke or the original goal.

Archive `evidence/qualified-atmosphere-source-sync-20261115/capture.json.gz`:
17527423bytes/SHA256f1c7d7a57fad6cb0223853e4024c3776c3b794409c9de2f0cbf34e06c6e548d8.
`tools/qualified-atmosphere-sync-evidence.mjs` replays raw HDR, source, all12state
and owner gates. Tests also reject shader/HDR corruption and a failed owner.
No production redeployment or new browser navigation occurred.

Final checks:38focused tests including the two archive replay controls,
Naga-enabled builder tests and two native profile export tests pass. Offline
`cargo check --manifest-path native/Cargo.toml --bin gl-native` completes in
33.83s with existing warnings; build validates195native profile modules,21staged
and8atomic modules. This is not native GPU/window acceptance. All143classic
browser scripts minify in memory with esbuild; root dist remains untouched.
Full npm packaging was not run because this workspace's builder targets the
existing root dist. Numeric raw evidence is separately retained in
`evidence/qualified-atmosphere-restored-numeric-20261115.zip`.

Cursor port job restore-qualified-atmosphere-20261115-4363ba9c failed during
snapshot because coordinator changed disjoint source files; NO executor ran.
No paid retry. Coordinator completed the bounded port locally. Future snapshot
preparation must finish before any source edit, even outside worker write scope.
