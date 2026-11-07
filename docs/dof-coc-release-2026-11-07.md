# DOF Radius Release Candidate

Base: main908d502ca. Only two runtime shader factories are selected:
`shaders/webgpu/ray-finish-entry.js` and `ray-finish-fast-entry.js`.
The isolated release does not include experimental indirect-light changes.

Shared DOF gathering and focus metadata now use the same inverse-depth lens
radius with actual projection scale and radial-ray off-axis correction. Sky
neighbor depths normalize misses to the same1e6m distance as center pixels.
The prior3200 heuristic saturated at32px even1m from a6m focus plane with
aperture0.06m; the new radius there is0.164957px at render height400/FOV120.

Five independent unit/projected-lens tests are in `tests/dof-coc.test.mjs`.
The working branch also passed full Node tests, Naga/Cargo check, production
bundling and a nine-case actual D3D12 scalar shader test. Its numeric source,
controls and readbacks remain on the research branch, not dependencies of this
minimal runtime release. None of these proves the all-mode final scene image,
strong-blur/foreground edge quality or FPS. Those visual gates remain open.

DOF remains optional, with existing modes/defaults. No new binding/ABI/resource,
sample-count, optics-order, projection or native platform branch was added.
Legacy monolithic and legacy character-fsMain CoC still need separate review;
ordinary Pro character composition uses the shared output DOF pass.

Selected-base tests/build and deployment status must be recorded after they
actually complete. This candidate document is not a successful deployment receipt.

Selected-base full Node suite (concurrency2) passed with exit0; the five focused
lens tests also pass. Selected `outputDof` and `focusMetadata` source exactly
matches Naga-checked research output (SHA b99fa5a7... and5ee40a21... respectively).
The first clean bundle attempt stopped at its undeclared WASM-directory link;
the guard was not weakened. A fresh packaging checkout with ordinary generated
WASM files is used for the final build; its result is still pending here.
