# Steam Demo Templates

Preparation only: no AppID/depot/account, portable game artifact, upload or store
release is created. Replace every REPLACE_WITH value using real Steamworks IDs.
Use a curated content directory, NEVER the repository or a developer target
directory. The recursive mapping intentionally maps only that curated directory.
Keep credentials/keys/source/build caches out of it. Validate asset licenses and
hashes. See docs/demo-store-readiness.md for acceptance gates.

Copy the two .vdf.in files to .vdf in a private staging directory. Use the DEMO
AppID, not the base-game AppID, and associate it with the base game in Steamworks.
Preview1 only performs a local SteamPipe preview; remove/change it intentionally
after inspection to upload. No SetLive field is included. First upload goes to
a private testing branch, not a public release. Launch-option executable/CWD
must match the validated portable package. Store review is a separate gate.

Official [demos](https://partner.steamgames.com/doc/store/application/demos)
and [SteamPipe](https://partner.steamgames.com/doc/sdk/uploading).
