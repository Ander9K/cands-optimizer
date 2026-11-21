# Cands Optimizer — Project Handoff

**Updated:** 2026-11-20  
**Purpose:** concise status and continuation notes for another developer or AI. This is a handoff, not a full chat transcript. No credentials are included.

## Repositories and current state

- **Private source:** [Ander9K/cands-optimizer](https://github.com/Ander9K/cands-optimizer), default branch `master`.
- **Public updater/download feed:** [Ander9K/cands-optimizer-updates](https://github.com/Ander9K/cands-optimizer-updates).
- GitHub Actions recognizes `.github/workflows/release.yml` as active.
- Latest source commit at handoff: `2efd1d86cf0364e54cc04c64e68085ef5d95c7fc` (`fix: scope Azure signing credentials to build`).
- No Azure Artifact Signing account/profile or release-environment credentials are configured yet.

## Work completed

- Rebuilt the desktop app in Electron with a redesigned UI, using the supplied Cands Optimizer branding.
- Added Windows optimization and maintenance features, including network-related settings, graphics, services, startup/tasks, apps, and cleanup tools. The UI and Windows tools live mainly in `src/ui/` and `src/engine/`.
- Added the Electron updater service, narrow preload/IPC API, in-app update status/check handling, and install-on-exit behavior. Packaged apps check shortly after launch and every six hours.
- Added an NSIS packaging configuration and a GitHub release workflow for signed releases.
- Expanded tests for updater state and Azure signing configuration.

### Relevant source files

- `electron/main.mjs`, `electron/preload.cjs`, `electron/update-service.mjs` — Electron lifecycle and updates.
- `src/ui/` — frontend UI.
- `src/engine/` and `src/engine/windows/*.ps1` — optimization engines and Windows operations.
- `electron-builder.config.cjs` — Azure Trusted Signing options and updater publisher identity.
- `.github/workflows/release.yml` — release-tag validation, tests, signing, and upload.

### Recent commits

- `eea7cb8279db` — Electron app and redesigned UI/UX.
- `98ed5692efb7` — app/tool source, updater, and initial release workflow.
- `ce1424d313d3` — Azure Trusted Signing release configuration.
- `2efd1d86cf03` — narrowed Azure credentials to the build step.

## Unsigned 1.0.1 release

- Public prerelease: [Cands Optimizer 1.0.1 (unsigned)](https://github.com/Ander9K/cands-optimizer-updates/releases/tag/unsigned-1.0.1).
- Asset: `Cands-Optimizer-Setup-1.0.1.exe` (122,229,215 bytes).
- Authenticode status was checked locally: installer and app executable are `NotSigned`.
- The prerelease intentionally contains **only the installer**—no `latest.yml` or blockmap. It is a manual download, not an automatic update release. Windows may show SmartScreen warnings.
- The unsigned build's `resources/app-update.yml` has no `publisherName`. Do not rely on an automatic unsigned-to-signed transition: manually install the first signed build so subsequent updates can verify the signing publisher.
- Existing 1.0.0 installs also need a manual install; they shipped without this updater.
- Local build output was cleaned after upload.

## Signed release setup still required

The workflow uses electron-builder's native Azure Trusted Signing integration. Its job references the GitHub Environment named `release`.

1. In Azure, create an Artifact Signing account and Public Trust certificate profile; complete identity validation. Assign the dedicated app registration/service principal the **Artifact Signing Certificate Profile Signer** role at the narrowest supported scope.
2. In GitHub **Settings → Environments → `release`**, add these secrets:
   - `AZURE_TENANT_ID`
   - `AZURE_CLIENT_ID`
   - `AZURE_CLIENT_SECRET`
   - `CANDS_UPDATE_RELEASE_TOKEN` — fine-grained token limited to the public update repo with Contents read/write.
3. Add these environment variables:
   - `AZURE_TRUSTED_SIGNING_ENDPOINT` — endpoint for the account's Azure region.
   - `AZURE_TRUSTED_SIGNING_ACCOUNT_NAME`
   - `AZURE_TRUSTED_SIGNING_PROFILE_NAME`
   - `WINDOWS_PUBLISHER_NAME` — exact publisher/Common Name from the signing certificate.
4. The signing client secret is exposed only to the packaging step; the update-repository token is exposed only to the publish step. Use a dedicated, least-privilege app registration and rotate its secret.
5. For the first signed update after the unsigned 1.0.1 build, bump the app version to **1.0.2** (update `package.json` and lockfile), test, then push a source tag such as `v1.0.2` on a commit reachable from `master`. The workflow requires tag/version equality and rejects tags outside `master`.

Azure setup references:

- [Microsoft Artifact Signing quickstart](https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart)
- [electron-builder Windows/Azure signing configuration](https://www.electron.build/v26/docs/features/code-signing/code-signing-win)

## Verification record

- Full test suite: **208 passed, 0 failed** after Azure signing configuration was added.
- Release workflow YAML and credential scoping were validated.
- Unsigned NSIS build succeeded; both installer and packaged app executable were verified `NotSigned`.
- GitHub confirmed the workflow is active and the unsigned prerelease contains only the installer asset.
- No signed release or automatic-update artifact has been published.

## Workspace caution

A local root-level `CandsOptimizer.exe` was present but intentionally excluded from commits as a user artifact. Do not remove or commit it without explicit user direction.
