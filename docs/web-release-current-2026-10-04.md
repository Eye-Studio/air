# Current web release preparation

Current public supersedes the historical checkpoints below: see
docs/performance-release-delivery-2026-10-10.md and recheck live HTTPS.
The release method below remains useful; its old SHA is not current provenance.

## Published artifact

Remote main and release branch now contain
`7e0151644aeec241d9799858ef235a10172a2c97`. Deploy Actions37215564110 completed
successfully, including container revision and public HTTPS verification.
Independent `node tools/verify-web-release.mjs https://airengine.tech/ 7e0151644aeec241d9799858ef235a10172a2c97`
confirms public build2026-10-04T16:07:34.114Z, app.3b406c84ab.js,
character.f6e175af79.js, styles.1eb65c50da.css; HTML and all bundle hashes match.
This replaces the stale4e741e5 public artifact, not the remaining feature gates.
Local HEAD/index deliberately remain at the prior baseline without file resets.
Actual public browser startup also passed in the SAME IAB2/tab8: default Glass
ran beyond83 simulation seconds, no observed console errors, inspected image
`.air-agents/public-glass-7e01516-20261004.png`. Its default256x144 budget,
visible aliasing and unfinished liquid quality remain explicit. Short keyboard
taps did not demonstrate a clearly visible tilt; full manipulation/pour
acceptance is not claimed. This closes delivered-source staleness, not water.

The prior continuation made progress by verifying the actual LAN/public source
mismatch. This continuation exports current web sources without touching the
normal index or including unrelated native work and global offline terrain.

## Source and validation

Candidate `.air-agents/web-release-v11-20261004/candidate.json` records source
tree `1b973573dfb42e4472c49049200bbdd52d5ea3ea` at main `fa4e4fa`, with 52
changed web paths. Independent npm ci, fresh wasm-pack 0.13.1 release build
from candidate physics sources, then npm run build succeed. The initial missing
WASM rejection was expected: generated pkg is deliberately not exported.
Candidate bundles: app.ab8423b0bd.js, character.f6e175af79.js,
styles.1eb65c50da.css. Its dirty/base manifest is not a publication SHA.

The existing IAB2/tab8 was reused at loopback4178. Default Glass ran beyond
93 simulation seconds with no observed console errors, at 256x144 then512x288.
HUD reported 57 completed renders/s, update+queue+feedback21.4ms and
draw+queue14.6ms in one512px sample. These are unmatched HUD observations,
not isolated GPU timestamps or an accepted performance improvement.
Screenshots: `.air-agents/web-release-v11-glass-startup-20261004.png` and
`.air-agents/web-release-v11-glass-512-20261004.png`.
Lake completed ordinary GPU startup and exposed active Jolt DEM collider;
errors[] and inspected `.air-agents/web-release-v11-lake-startup-20261004.png`.
Its black shore, strong aliasing and unfinished water quality remain open.
The main-worktree 1449 JS tests pass in42151.9135ms; this is not automatically
the final release-tree test count or native parity acceptance.

Cursor readiness review5873db1e terminated at240.678s with no report/edits;
no automatic paid retry. Codex Herschel independently checked source identity,
171 literal local-import paths and11 WGSL resources with no package/startup
blockers. Sparse geometry and capillarity remain explicit URL opt-ins, not
ordinary defaults. That review does not establish experimental GPU correctness.

## Release boundary and open work

Exclude unhooked `engine/water/floor-boundary-samples.mjs` from this release.
Kant's final review found a real near-f64-resolution membership discrepancy
between anchored admission and returned centers, plus differing shell tolerance
in the oracle. These must be resolved before its integration; ten passing CPU
tests do not close the findings. It has no production imports. Do not alter the
sealed candidate source snapshot to hide the finding; derive a new release tree.

Carry reviewed feature-branch tests and water references alongside selected web
sources. Keep unrelated native WIP, offline assets and the user's normal index
untouched. Rebuild provenance from the final commit before deployment. Verify
trusted public HTTPS manifest/HTML/bundle bytes against that exact commit and
actual public browser startup before calling the stale-source mismatch closed.

Derived release tree4bcdeb0bc137b7a2c6bb304c8bf2df1529edd552 removes the
unhooked floor sampler and adds feature-branch tests/references plus three
reviewed shared-shader diagnostic native files (not the unrelated native WIP).
Its136 changed paths preserve the normal-index SHA
c152971174af69d5a555d52c7219d5810cb229dd2a02d915035e967c88541576.
Independent npm ci and fresh WASM/build pass again; the exported release tests
pass789/789 in13452.3164ms. The lower count than the main-worktree1449 is explicit:
unrelated/unpublished tests are not silently included in the selected release.
These source checks still do not close full visual/performance acceptance.

Pouring, connected puddles, visible mass, physical wetting/tension, high-quality
waves/AA, native parity, geography detail and audio delivery remain goal gates.
Publishing the experimental scene is not completion of these requirements.
