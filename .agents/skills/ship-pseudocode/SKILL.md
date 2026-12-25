---
name: ship-pseudocode
description: Build and ship the PseudoCode fork of T3 Code. Covers the signed macOS DMG, the Linux AppImage, .deb and t3 archives, the iOS TestFlight upload, the T3CODE_* branding variables that rename the app, credential handling, and why upstream's release workflow cannot run here. Use when asked to build the desktop app, build for Linux, cut a fork release, push a TestFlight build, change the app name or icon, or when a fork build comes out named "T3 Code".
---

# Ship PseudoCode

PseudoCode is the pseudoseed fork of T3 Code. Upstream's release workflow cannot run in this fork
(see [CI cannot release this fork](#ci-cannot-release-this-fork)), so the macOS and iOS builds run
on a Mac by hand, and Linux runs in the fork's own `pseudocode-linux.yml` workflow.

Three ship targets exist: a signed macOS DMG with the darwin-arm64 `t3` CLI archive, Linux x64 and
arm64 desktop packages with their `t3` CLI archives, and an iOS TestFlight build. Windows and
Android are unbuilt here.

## Ship it

One command each. All run from anywhere in the repo. Run `ship-mac.sh` first: it creates the
release that the Linux workflow adds to.

```sh
.agents/skills/ship-pseudocode/scripts/ship-mac.sh          # arm64 DMG and t3 CLI; no Intel build
gh workflow run pseudocode-linux.yml --repo pseudoseed/t3code_dev -f tag=pseudocode-v<version>
.agents/skills/ship-pseudocode/scripts/ship-ios.sh          # TestFlight upload
```

The scripts handle the parts that are easy to get wrong: they pick the exact Node `package.json`
pins and stop if it is missing, put `/usr/bin` ahead of Homebrew, export the branding variables the
desktop build needs, bump the iOS build number, pass the signing team to every target, and verify the
result before claiming success.

`ship-mac.sh` builds only from `origin/main` with a clean tree: release changes reach main through
a merged PR first, and the release is cut from that merged commit. It ends with `spctl` reporting
`source=Notarized Developer ID`, then uploads the DMG to a **draft** GitHub release under the tag
`pseudocode-v<version>`, pinned to the built commit, taking the version from
`apps/server/package.json`, which is the one electron-builder stamps onto the artifact. Anything
less than a notarized result is a failure, not a warning, and
uploading only happens after verification passes: an unnotarized DMG on a release page is worse
than no DMG, because macOS refuses to open it. Publish it once the build verifies; there is no
approval gate: `gh release edit pseudocode-v<version> --repo pseudoseed/t3code_dev --draft=false --latest`.

The tag is deliberately not `v<version>`. The release workflow triggers on `v*.*.*` and cannot
produce a usable artifact here, so a tag in that shape starts a run guaranteed to fail.

The release carries `latest-mac.yml`, the zip, and both blockmaps alongside the DMG, because that
is what "Check for updates" reads. electron-updater takes the version from `latest-mac.yml` and
downloads the zip; the DMG is only for a person clicking Download. Those files exist only when
`T3CODE_DESKTOP_UPDATE_REPOSITORY` is set at build time, which is also what writes `app-update.yml`
into the app bundle. Without it the app reports updates as disabled rather than failing, so the
symptom is a dead menu item and no error anywhere.

A release bump touches four files, the way upstream's own release commit does: `apps/server`,
`apps/desktop`, `apps/web`, and `packages/contracts`. Bumping only one leaves the tag and the DMG
filename disagreeing.

`ship-ios.sh` ends when Apple accepts the upload. The build then processes for 5 to 15 minutes
before appearing in TestFlight, so an empty build list right after upload is normal. Report the
upload as done and processing rather than waiting on it.

`ship-ios.sh` builds the number after the newest upload App Store Connect lists, so any checkout
with `.env.local` picks the right one. To check a build later, `scripts/testflight.mjs status <build>`
prints its processing state (`PROCESSING`, then `VALID`, or `INVALID` or `FAILED`), and
`scripts/testflight.mjs latest` prints the newest upload's number. Four October 2026 builds carry
date-style numbers (2026102701 to 2026102704), so the newest upload, not the highest number, is the
one to count from.

## Linux

Linux packages must be built on Linux (`build-desktop-artifact.ts` refuses on a Mac), so
`pseudocode-linux.yml` builds them on GitHub's Ubuntu 24.04 runners, x64 and arm64, when started
by hand. It looks up the release named by `tag`, builds the exact commit that release is pinned to
(refusing one that is not on main), fails if `apps/server/package.json` there disagrees with the
tag, and uploads the AppImage, the .deb, `latest-linux*.yml` and
`t3-<version>-linux-<arch>.tar.gz`. The AppImage carries its own blockmap, so Linux has no
`.blockmap` files. The x64 job also opens the packaged app under Xvfb. Nothing is signed; Linux has
no signing step upstream either. It needs no secrets: the branding values are written into the
workflow, and only the two jobs that read or write the release get write access. The publish job
accepts only those eight file names, because the build job runs third-party code and the release
also holds the signed macOS files.

`-f dry_run=true` builds and tests both architectures without touching the release; the files stay
on the run page for 7 days. A run that uploads must start from main.

When Linux needs a fix after `ship-mac.sh` made the draft, merge the fix, point the draft at the
merge commit with `gh release edit pseudocode-v<version> --repo pseudoseed/t3code_dev --target <sha>`,
and run the workflow again; it only builds the pinned commit. If the fix changes anything the Mac
build reads, rerun `ship-mac.sh` from that commit too. It replaces the files on an existing draft
but leaves the pin alone.

`SHA256SUMS` is shared. `ship-mac.sh` and the workflow both rebuild it from the hashes GitHub
records for every `t3-*` archive on the release (`write_release_sums` in `scripts/_common.sh`; the
workflow repeats the query), and upload it with the update manifest after everything else. Neither
side carries the other's lines forward, so a failed or repeated run cannot drop them.

Installing on Ubuntu: `sudo apt install ./PseudoCode-<version>-amd64.deb` updates itself with a
password prompt. The AppImage (`PseudoCode-x86_64.AppImage`; `T3-Code-x86_64.AppImage` in 0.1.15
and earlier) needs no install and replaces itself in place on update. For a headless host, install
the `t3` CLI with `scripts/install.sh`
(`curl -fsSL https://raw.githubusercontent.com/pseudoseed/t3code_dev/main/scripts/install.sh | sh`)
or connect over SSH from the desktop app, which installs the same archive.

## The t3 CLI archive

SSH remote installs, `t3 update`, server self-update, and the mobile "check for server update"
all read the fork's GitHub releases, not upstream's. The repository and the `pseudocode-v` tag
prefix live in one place, `packages/shared/src/cliRelease.ts`; `scripts/install.sh` and
`scripts/install.ps1` repeat them because shell cannot import it. An upstream sync that touches
those lines must keep the fork values, or every one of those paths installs upstream's build.

`ship-mac.sh` builds `t3-<version>-darwin-arm64.tar.gz` after the DMG verifies, signs it with the
same Developer ID, notarizes it through the same keychain profile (`APPLE_KEYCHAIN_PROFILE`, read
by `scripts/build-cli-archive.ts`), runs `scripts/smoke-cli-archive.ts`, writes `SHA256SUMS`, and
uploads both to the release. A missing "Notarized t3" line fails the run.

The Mac builds only darwin-arm64. Node single-executables do not run on Intel Macs, so there is no
darwin-x64 archive anywhere. Linux archives bundle `libatomic` found through `ldd` and `dpkg` and
need `patchelf`, so `pseudocode-linux.yml` builds linux-x64 and linux-arm64. Windows cross-builds
need `cargo-xwin` and the MSVC Rust targets, and ship unsigned without Azure Trusted Signing. A
release's `SHA256SUMS` lists what it publishes. On any other platform, or before the Linux
workflow has run for that release, an SSH host stops with "publishes no t3 archive for <platform>"
and `t3 update` with "No release archive was published", both before downloading.

The fork publishes no nightly or preview builds, so `t3 update --channel` accepts only `stable`
and the mobile check compares every host against the latest stable release.

## Credentials

Set them up once by following [`ROTATION.md`](ROTATION.md). The short version of the rules:

- The Developer ID signing key lives in the **login keychain**, generated by Keychain Access. There
  is no key file and no passphrase.
- Notarization runs off a notarytool keychain profile named `pseudocode`. No key id, issuer id, or
  path appears in any command.
- The only secret file is the App Store Connect `.p8` at `~/.appstoreconnect/private_keys/`, mode 600. Apple's tools find it by key id.

Never generate a signing key with `openssl` into a file, and never put a passphrase or keychain
password on a command line. That is how the previous credential ended up in plaintext in an agent
transcript and had to be revoked. `.claude/settings.json` denies the commands that do it.

## Branding variables

`.env.local` at the repo root is the source of truth. It is gitignored, so a fresh clone or a new
worktree needs it copied in.

| Variable                           | Value                                 | Reaches                                                                          |
| ---------------------------------- | ------------------------------------- | -------------------------------------------------------------------------------- |
| `T3CODE_APP_NAME`                  | `PseudoCode`                          | desktop product name, mobile app name, iOS project and scheme name, sidebar mark |
| `T3CODE_APP_ICON`                  | `assets/pseudocode/app-icon-1024.png` | macOS and Linux desktop icon, mobile icon                                        |
| `T3CODE_WEB_ICON`                  | `assets/pseudocode/app-icon-180.png`  | web apple-touch icon, which is the loading screen                                |
| `T3CODE_DESKTOP_UPDATE_REPOSITORY` | `pseudoseed/t3code_dev`               | the repo the shipped desktop app checks for updates                              |
| `T3CODE_IOS_BUNDLE_ID`             | `com.pseudoseed.pseudocode`           | iOS bundle identifier                                                            |
| `T3CODE_IOS_TEAM_ID`               | `PTQN7W6777`                          | iOS signing team                                                                 |
| `T3CODE_ASC_KEY_ID`                | App Store Connect key id              | iOS archive, export, and upload                                                  |
| `T3CODE_ASC_ISSUER_ID`             | App Store Connect issuer id           | same                                                                             |

The mobile config reads `.env.local` directly. **The desktop build does not**: it reads
`T3CODE_APP_NAME` and `T3CODE_APP_ICON` from the process environment, which is why `ship-mac.sh`
exports them. An app bundle named `T3 Code.app` means the build ran without that export.

`T3CODE_APP_NAME` also names the downloaded file, the DMG volume title, and the Windows executable.
Windows uses the checked-in PseudoCode `.ico` generated by `vp run icons:export`.

Passkeys are off in this fork by design. Upstream signs an Associated Domains entitlement for T3
Connect passkeys, which needs a provisioning profile the fork has no App ID for. With
`T3CODE_MACOS_PROVISIONING_PROFILE` unset the build signs as an ordinary Developer ID app and leaves
the entitlement out. Everything except desktop passkey sign-in works.

## Direct install to a device

For a build over a cable rather than through TestFlight, `apps/mobile/README.md` covers
`vp run ios:release --device <hardware-udid>`, the one-time `-allowProvisioningUpdates` step for a
new bundle identifier, and the Personal Team limits.

## CI cannot release this fork

`.github/workflows/release.yml` runs on tags and on a nightly schedule, and it cannot produce a
usable fork artifact. Three of its jobs depend on infrastructure only pingdotgg owns:

- `relay_public_config` runs `vp run --filter t3code-relay deploy --stage prod --read-state` against
  Cloudflare and PlanetScale, and the `build` job needs it to succeed.
- `publish_cli` publishes the npm package `t3`.
- `deploy_web` deploys to Vercel and aliases `app.t3.codes`.

The macOS signing step also hard-fails when `CSC_LINK` is set without `APPLE_TEAM_ID` and
`MACOS_PROVISIONING_PROFILE`, which is the passkey setup the local build already treats as optional.

Do not push a version tag to this fork expecting a release. Making CI work would mean gating those
three jobs behind a repository variable and relaxing the signing precondition; that work has not
been done. `pseudocode-linux.yml` is the fork's own workflow, separate from `release.yml`, and runs
only when started by hand.

## Errors and what they mean

| Symptom                                         | Cause                                                                                                                                                              |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ERR_UNKNOWN_FILE_EXTENSION ".ts"`              | Node 20 on PATH. The ship scripts pick the Node `package.json` pins; a hand-run command must too.                                                                  |
| `command not found: vp`                         | `node_modules/.bin` missing from PATH.                                                                                                                             |
| `Rust/Cargo and the requested Rust target`      | Rust missing. `brew install rustup`, then `rustup default stable`; `_common.sh` puts its `cargo` on PATH.                                                          |
| App bundle named `T3 Code.app`                  | `T3CODE_APP_NAME` not exported for the desktop build.                                                                                                              |
| `skipped macOS notarization`                    | No notarytool keychain profile named `pseudocode`. `ROTATION.md` step 6.                                                                                           |
| `codesign ... errSecInternalComponent`          | The keychain holding the signing key is locked, so `codesign` sees the identity but cannot use the key.                                                            |
| `Cloud signing permission error`                | The App Store Connect API key lacks the Admin role.                                                                                                                |
| rsync failure during iOS export                 | Homebrew's rsync ahead of `/usr/bin` on PATH.                                                                                                                      |
| App Store Connect rejects the upload            | Build number already used. `ship-ios.sh` sets `T3CODE_IOS_BUILD_NUMBER` from App Store Connect; a hand-run archive does not.                                       |
| `requires a development team` on an extension   | Expo writes `appleTeamId` onto the app target only. `ship-ios.sh` passes `DEVELOPMENT_TEAM` to every target; a hand-run archive must too.                          |
| duplicate `.xcframework-ios.signature`          | A binary target inside a pod's SwiftPM dependency. Its signature is collected twice and both copy into one Signatures folder. Pin below the release that added it. |
| macOS refuses to open the DMG elsewhere         | Signed but not notarized.                                                                                                                                          |
| `Failed to create release, "workflow" scope`    | `gh` resolved to the `upstream` remote, where this account has read only. The script passes `--repo` derived from `origin`.                                        |
| Release tag and DMG filename disagree           | The version bump missed `apps/server/package.json`.                                                                                                                |
| "Check for updates" does nothing                | The build ran without `T3CODE_DESKTOP_UPDATE_REPOSITORY`, so the app has no `app-update.yml` and reports updates as disabled.                                      |
| `The t3 CLI archive was NOT notarized`          | No notary credentials reached `build-cli-archive.ts`, so it signed without notarizing. A hand-run build must export `APPLE_KEYCHAIN_PROFILE`.                      |
| SSH host: `publishes no t3 archive for ...`     | The release has no archive for that host. For Linux, run `pseudocode-linux.yml` for that tag; for Windows, install that `t3` version on the host by hand.          |
| Linux workflow: `No release pseudocode-v...`    | `ship-mac.sh` has not created the release yet. Run it first; the workflow only adds to an existing release.                                                        |
| Linux workflow: `Only a run from main ...`      | An uploading run was started from another branch. Start it from main, or pass `-f dry_run=true`.                                                                   |
| Linux workflow: `... which is not on main`      | The release is pinned to a commit outside main's history. Cut the release from merged main with `ship-mac.sh`.                                                     |
| Linux workflow: `Unexpected file from ...`      | The build produced a file outside the eight allowed names. Find out what made it before widening the list.                                                         |
| `Could not check for release ...`               | `gh release view` failed for a reason other than "release not found". `ship-mac.sh` stops rather than risk a second draft with the same tag.                       |
| Linux workflow: `... but the tag says ...`      | The release is pinned to a commit whose `apps/server/package.json` has another version, so the release was cut before the bump merged.                             |
| Linux arm64 smoke: `undefined symbol: napi_...` | The arm64 `t3` was injected with `postject`, which breaks add-on loading on Node 26.14+. It must build with `--build-sea`; see `scripts/lib/linux-arm64-sea.ts`.   |
