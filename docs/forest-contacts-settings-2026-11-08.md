# Forest Contacts And Scene Settings

## Temporary Scene Defaults

The lab scope changed shared controls to disable Sun/Atmosphere and choose flat
ambient/ray rendering, but did not restore them. Returning to the menu and then
entering the forest inherited those programmatic overrides. This can suppress
fog independently of the fog shader. It is distinct from a user deliberately
disabling the global Atmosphere toggle, which must remain supported.

`env/browser/scene-setting-overrides.mjs` snapshots the exact values before
temporary assignment. It emits no input/change events and writes no persisted
preferences. Actual user input marks an individual field as owned by that user;
those changes survive exit. On scene closure, untouched fields restore once
and all helper listeners are removed. The app now uses this helper for all six
existing lab overrides; renderer/game flags remain unchanged within the lab.
No extra GPU work or renderer boot is used to reset preferences.

`tests/scene-setting-overrides.test.mjs` executes real JSDOM controls/events:
lab->forest restores original Sun/Atmosphere, explicit original/user-disabled
values remain disabled, select values and disposal are correct, malformed
patches reject before mutation and actual app exit invokes restoration.
This is a DOM/lifetime regression test, NOT ordinary browser/image verification.

## Actual Jolt WASM

`tests/forest-physics.test.mjs` loads installed `jolt-physics`1.1.0 once and runs
sequential real worlds, not a fake/stub physics adapter. It generates the shared
forest and uses actual `EnginePlayer` constants: collision radius and ground
offset both.36m. The player proxy is a sphere, not a full skeletal/capsule body.

Observed final focused run:

| Case | Actual result |
| --- | --- |
| Full authored membership | 624 trunks + planet tangent =625 static bodies |
| Explicit20/24m interest selection | 30 or32 retained trunks, source slot0 player retained |
|120 clear-space steps | .796881m advance,120 ground contacts, minimum trunk gap4.93m |
|120 driven trunk steps |93 side-normal contacts, stopping distance .400017m |
| Translated by[1e9,-1e9,1e9] |93 contacts, .400019m stopping distance |
| Forced anchor rebase |219.9999999m out and return, stable finite state |

Worst sphere/OBB overlap is about.0193mm; the assertion budget is1mm. Near/far
stopping and final gaps differ by less than.01mm. WASM temp counts return to0
and each adapter is destroyed. These qualify selected trunk/tangent-ground
cases only: no all-tree interactive walk, skeletal collision, native solver
parity or game FPS claim. The explicit interest radii are test inputs, NOT a
claim that the live scene always has only30 active trunks.

Reproduce: `node --test tests/forest-physics.test.mjs` (5pass, no skip). The
full Node run5325pass/38skip/0fail,122.0s preceded the final worker revision to
runtime player constants; the coordinator separately reran the final5 tests.
Settings/reentry focused8/8 pass. No native generation overlaps these tests.

## Local Build And Open Gates

Web build149.6s succeeds at revision6506ad515+local changes. Existing HTTPS4173
serves `app.33ce326946.js` and `character.2f8d638c84.js`; trusted HTTPS200 response
bytes match disk. The forest is still at `/ground/?scene=forest`. No new server
or tab was opened. Public deployment is unchanged.
App1,866,314B/SHA256 `33ce3269466dcb25ce9e199e445e96da457da388963fdc28fe38c9005fb4b2f2`;
module1,251,289B/SHA256 `2f8d638c846f66e4851b35c8d4bb008b620b9f865abe5d63aa6a3a7435daf879`.

Browser interactive controls, foreground CPU/GPU/FPS, tree secondary visibility/
shadows and native scene registration remain open. The previous isolated forest
GPU image remains component evidence, not a new whole-frame acceptance.
