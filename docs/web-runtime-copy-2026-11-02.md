# Portable Runtime Asset Copy

## Cause And Implementation

The ordinary observer candidate's npm build previously failed while fs.cp
attempted to recreate an asset-store junction inside dist (Windows EPERM).
Copying developer links also makes a distribution dependent on that checkout.
This was packaging, not shader compilation or the Earth FPS bottleneck.

tools/copy-web-runtime-input.mjs materializes bytes using dereference:true.
tools/build.mjs retains the existing includeReleaseAsset logical-path filter.
Only two explicitly declared DIRECTORY links are admitted: verified ETOPO
tiles-60s and BMNG tiles-lod. Other included links, including nested links and
cycles inside a declared donor, fail closed. Excluded paths are never copied.
File links are not admitted. Missing required roots and copy/filter/permission
errors propagate; only missing optional inputs return false. stat rather than
access detects dangling Windows junction roots consistently.

Independent Codex reviewer Sartre identified that an initial blanket dereference
could include private files through an unexpected assets/misc/private junction.
The default-deny declaration guard and actual .env negative test address it.
The real release-filter test also excludes unlisted/raw files inside a declared
pack. Review did not execute tests or independently re-review the final guard.
No link deletion/replacement, security setting change or approval bypass.

The helper is part of the production tool import closure. Its exact workflow
path is listed in .github/workflows/deploy.yml; tools/** remains excluded so
research probes do not trigger deployment.

## Candidate Evidence

17focused copy/provenance checks PASS, no skips. Actual Windows junctions,
independent binary bytes, donor mutation, logical filter addressing, secret
link rejection, real release exclusions, nested cycles, dangling roots and
copy/filter failures covered. First full run exposed the missing deploy trigger;
that path was added rather than weakening the closure test. Final2866checks:
2835PASS31skip0fail71.742s. Skips are not native/GPU acceptance.

Actual npm run build PASS117.1s on candidate e2090337+these edits, dirty metadata
explicit. Includes complete prepared data verification and asset packaging.
App0f05b0d4f7/character3a4ffd4548/stylesbe87. Not a clean release tree yet.
Actual output SHA validation:2592ETOPO tiles/945686016B,43688BMNG pyramid files/
967641715B; complete dist79959files/2789120438B/914directories, ZERO links.
Audit walks lstat before recursion and rejects links; raw report and logs in
docs/evidence/web-runtime-copy-2026-11-02/. This verifies the real output,
not merely a mock copy call or original donor metadata.

No shaders, game data, physics or native source changed by this fix. The current
workbench also includes the separately tracked local observer candidate; isolate
the copy commit onto main before release checks. Main/public delivery and clean
release gates must be recorded separately. This is NOT an FPS/visual fix or
completion of the engine goal; actual reflection geometry/sky cost stays open.

## Main-Derived Release Gate

Researcheef0feb3 was cherry-picked onto actual origin/main9f0846b3 as5f269ce9.
Feature-map conflict resolved by keeping ONLY the packaging entry; the ordinary
observer/source changes are excluded. Verified diff has no game/renderer/RHI/
shader/native/physics/data/index/style changes. No unfinished graphics candidate
is bundled with this release. Separate proposed hybrid contract is docs only.

Release full2865checks:2834PASS31skip0fail73.584s. Actual npm run build PASS
126.6s, app828d1bf3cb/character3a4ffd4548/stylesbe87. Local provenance5f269ce9
explicitly dirty because evidence/docs changed; NOT called a clean source tree.
Actual release output audit independently re-read2592terrain tiles and43688
pyramid files against pinned SHA, traversed79959files/2789119662B/914directories,
ZERO links. Report also records build metadata and unchanged runtime source
check. Assembly check passes; not an additional GPU/native runtime measurement.

No deleted/replaced source junction or security adjustment was required.
Production CI delivery must still be observed separately; this releases a
packaging correction, not a new renderer performance/visual improvement.

## Public Delivery

Main1982796f7c1c444c80958cb46604ea0e144bf712 delivered. Deploy41363507195
SUCCESS, completed2026-11-01T23:48:13Z; public built23:46:43.963Z. Independent
trusted HTTPS verifier passed exact revision, HTML references, bundle content
hashes and declared UI assets. Public app4e3ba0b1af/character3a4ffd4548/stylesbe87;
landing JSd91d546fd2/CSS00c6d53919. Raw CI progress/final and HTTPS JSON retained.

Existing Chrome3/tab1570325110 public menu observed, then explicitly reloaded.
Current DOM script URLs match delivered bundles; actual menu visible, console
errors[]. Screenshot and DOM saved. No scene/GPU started for this copy-only
release: no rendering quality/FPS/native runtime claim. No game/RHI/shader/data
source changed; ordinary observer research was not promoted. No duplicate
deployment or Telegram network-test messages sent. Full original goal ACTIVE.
Docs-only follow-up needs no second deploy; runtime remains1982796f.
