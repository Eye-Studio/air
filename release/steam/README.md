# Steam Demo Preview Plan

Offline preparation only. `tools/stage-steam-demo-preview.mjs` builds a
Preview=1 SteamPipe VDF plan from a directory that already passes
`verifyNativeDemoPackage`. It does not create AppIDs, depots, accounts,
uploads, installs or store releases.

## Explicit depot mappings

The planner emits one `FileMapping` per verified manifest payload path,
matching Valve's advanced FileMapping contract
([SteamPipe uploading](https://partner.steamgames.com/doc/sdk/uploading#advanced)):
`LocalPath` is the exact relative **file**; `DepotPath` is the destination
**directory** (`.` for root files; nested parent with a trailing `/`). The
resulting depot path equals the same relative path (root executable stays at
depot root; nested files keep their parent folders) with no base-filename
doubling. Paths are VDF-escaped. It does not use recursive wildcards such as
`LocalPath "*"` / `recursive 1`. By default it omits the internal
`package-manifest.json` from the depot (staging metadata, not ship content);
pass `includePackageManifest: true` only when that internal file must be listed.

## Output and Preview=1

Output must be a new directory outside the package content root. Written files:

- `app_build_demo.vdf` — AppID, Desc, absolute ContentRoot/BuildOutput, Preview "1", depot reference
- `depot_build_windows.vdf` — DepotID plus explicit one-file mappings
- `steam-build-output/` — empty BuildOutput directory for later local preview logs

`Preview` is always `1`. Valve documents that SteamPipe preview emits local
logs and a file manifest only (no upload):
[SteamPipe uploading](https://partner.steamgames.com/doc/sdk/uploading).
This tool never invokes SteamCMD, never claims SteamCMD parsed these files,
and never writes credentials, `Local`, `SetLive` or upload/live branches.

## Private IDs

AppID and DepotID must be numeric private Steam ids supplied by the owner.
Repository tests use clearly synthetic ids only. Do not commit real ids.
Curated content remains the verified portable package; never point ContentRoot
at the repository or a developer build tree.

Hand templates `app_build_demo.vdf.in` / `depot_build_windows.vdf.in` remain
placeholders. Prefer the offline planner for exact allowlisted mappings.
See `docs/demo-store-readiness.md` for open store gates.

Official [demos](https://partner.steamgames.com/doc/store/application/demos)
and [SteamPipe](https://partner.steamgames.com/doc/sdk/uploading).
