# Cands Optimizer — Project Handoff

**Updated:** 2026-11-22
**Purpose:** concise status and continuation notes for another developer or AI. This is a handoff, not a full chat transcript. No credentials are included.

## Repositories and current state

- **Private source:** [Ander9K/cands-optimizer](https://github.com/Ander9K/cands-optimizer), default branch `master`.
- **Public updater/download feed:** [Ander9K/cands-optimizer-updates](https://github.com/Ander9K/cands-optimizer-updates).
- GitHub Actions recognizes `.github/workflows/release.yml` as active.
- Base source commit before this implementation: `ac429953ce327bad19a85d388153de9a71fc75bd`; Ed25519 update implementation commit: `f6437f73f7482e1b01c4d67300f79b11b2a72795`; updater lifecycle fix: `c4235f75eeb2ff54e03232e1e8c557a7af270a4e`.
- A new Ed25519 keypair was created for update metadata. Its private key is stored outside the repository at `C:\Users\Ander2K\.cands-optimizer-update-signing\ed25519-private.pem`; the matching `UPDATE_SIGNING_PRIVATE_KEY_BASE64` Actions secret is configured on the private source repo. Never commit or print the private key.

## Work completed

- Rebuilt the desktop app in Electron with a redesigned UI, using the supplied Cands Optimizer branding.
- Added Windows optimization and maintenance features, including network-related settings, graphics, services, startup/tasks, apps, and cleanup tools. The UI and Windows tools live mainly in `src/ui/` and `src/engine/`.
- Added the Ed25519 updater verifier, pinned to the app's embedded public key. It validates the NSIS temporary filename and contents, then verifies the final `update-downloaded.downloadedFile` on both fresh and cached downloads before exposing install; the final file is re-hashed immediately before launch.
- The Windows installer remains unsigned by Authenticode. GitHub prerelease metadata is signed with Ed25519; SmartScreen may still warn.
- Bumped the bootstrap release to `1.0.2`. The release workflow builds unsigned NSIS and publishes only prereleases so old stable-channel clients cannot silently install the bootstrap.

### Relevant source files

- `electron/main.mjs`, `electron/preload.cjs`, `electron/update-service.mjs` — updater lifecycle and IPC.
- `electron/update-signature.mjs`, `electron/update-public-key.mjs` — pinned manifest verification and embedded public key.
- `scripts/sign-update-manifest.mjs` — release metadata hashing/signing; private key comes only from GitHub Actions secret.
- `package.json`, `electron-builder.config.cjs` — unsigned Windows packaging and prerelease feed configuration.
- `.github/workflows/release.yml` — test, package, sign manifest, and publish release assets.

### Recent commits

- `eea7cb8279db` — Electron app and redesigned UI/UX.
- `98ed5692efb7` — app/tool source, updater, and initial release workflow.
- `ce1424d313d3` — Azure Trusted Signing release configuration.
- `2efd1d86cf03` — narrowed Azure credentials to the build step.
- `f6437f73f748` — Ed25519-authenticated update manifests and prerelease release workflow.
- `c4235f75eeb2` — verify final NSIS update files on fresh downloads and cache hits.

## Unsigned 1.0.1 release

- Public prerelease: [Cands Optimizer 1.0.1 (unsigned)](https://github.com/Ander9K/cands-optimizer-updates/releases/tag/unsigned-1.0.1).
- Asset: `Cands-Optimizer-Setup-1.0.1.exe` (122,229,215 bytes), with no `latest.yml` or blockmap.
- The installer and app executable are not Authenticode-signed. This prerelease remains manual-download only.
- Existing 1.0.1 installs lack the Ed25519 public-key verifier. They must manually install the first 1.0.2 bootstrap; the 1.0.2 release is a GitHub prerelease so those older stable-channel clients do not auto-install it.
- New installs use the signed prerelease channel (`allowPrerelease=true`) and verify every update manifest and installer before installation.
- Keep future update releases as prereleases until a deliberate channel migration; changing to stable releases could expose old clients to an unsigned auto-update path.
- Existing 1.0.0 installs shipped without the updater and also need a manual install.
- Local build output was cleaned after the unsigned 1.0.1 upload.

## Ed25519 update release setup

The update binary is unsigned by Authenticode. A canonical release manifest binds the version, GitHub tag, installer filename, SHA-256, and file size; Ed25519 authenticates that manifest. The app embeds only the public key.

1. Preserve and back up `C:\Users\Ander2K\.cands-optimizer-update-signing\ed25519-private.pem`. Losing it requires a manual bootstrap with a rotated public key. Never commit the file.
2. `UPDATE_SIGNING_PRIVATE_KEY_BASE64` is already configured as a repository Actions secret. The signer checks that its derived public key matches the app's embedded key; the secret is exposed only to the manifest-signing step.
3. Create a fine-grained GitHub PAT limited to `Ander9K/cands-optimizer-updates` with **Contents: read/write**, then add it as the source repository Actions secret `CANDS_UPDATE_RELEASE_TOKEN`. Do not use the broad local `gh` token in Actions.
4. Commit and push the version `1.0.2` source changes to `master`, then tag that commit `v1.0.2`. The workflow rejects tags that do not match `package.json` or are not reachable from `master`.
5. The workflow runs tests, builds an unsigned NSIS installer, signs `cands-update-manifest.json`, and publishes the installer, `latest.yml`, blockmap, manifest, and detached signature as a GitHub prerelease.
6. `publisherName: Cands Optimizer Ed25519 update manifest` in the feed config is only a sentinel that makes electron-updater call the custom verifier; it is not a Windows publisher identity or Authenticode signature.

## Verification record

- Full test suite after lifecycle hardening: **222 passed, 0 failed**, including real `electron-updater` NSIS fresh-rename and cached-restart lifecycle tests.
- Release workflow YAML parsed successfully; the installed GitHub CLI supports its draft/prerelease flags.
- Windows NSIS 1.0.2 smoke build after lifecycle hardening succeeded unsigned. Generated `app-update.yml` contains `releaseType: prerelease` and the verifier sentinel; `latest.yml` and blockmap were generated. This is a packaging smoke artifact only; no signed release has been published.
- GitHub Actions secret `UPDATE_SIGNING_PRIVATE_KEY_BASE64` is configured. The fine-grained `CANDS_UPDATE_RELEASE_TOKEN` is not configured, so publishing is not ready.
- The existing unsigned 1.0.1 prerelease remains installer-only; no signed update release has been published.

## Workspace caution

A local root-level `CandsOptimizer.exe` was present but intentionally excluded from commits as a user artifact. Do not remove or commit it without explicit user direction.
