# Repozuno

Repozuno is a Windows and macOS desktop app for managing groups of local Git repositories. Add a workspace to see branch status, fetch updates or fast-forward several repositories in one batch.

## Install

- **Windows x64.** Run the setup executable and open Repozuno from Start or the desktop shortcut.
- **macOS 13 and later.** Open the universal DMG and drag Repozuno to Applications. The package supports Apple Silicon and Intel.

Choose the installer for your platform from [GitHub Releases](https://github.com/luqmannulhakimm/repozuno-v2/releases) when a stable release is available. Install Git 2.31 or later on your machine. Repozuno checks at startup and offers **Install Git**, **Choose Git** and **Check again** when it needs help finding Git.

## Use a workspace

1. Select **Add workspace** and choose a Git working tree or its parent folder. Repozuno looks in the selected folder and its immediate subfolders.
2. Use a row’s **Use** checkbox to control whether it participates in batches. Search and status filters affect the list only.
3. Choose **Refresh** to rediscover repos, read local status and fetch the included repos. **Fetch all** fetches the existing selection. **Pull all** fetches and fast-forwards eligible working trees.
4. Open **Activity** for individual results and diagnostics. **Cancel pending** lets active commands finish. **Retry failed** requeues failed jobs.

Git operations use up to five parallel slots by default. Set a limit from 1 to 16 in **Settings**. Linked worktrees that share Git refs run one at a time. Pull skips uncommitted changes, detached or unborn branches, missing upstreams, ongoing operations and diverged histories. Git operations honor trusted repository configuration and can run its hooks or filters.

## GitHub account

Select **Settings → GitHub account → Sign in with GitHub** for HTTPS remotes on GitHub.com. Sign-in runs in your default browser using the included Git Credential Manager. The device-code option is available from the same screen. The helper keeps Repozuno’s credential in a dedicated namespace in Keychain or Windows Credential Manager. **Sign out** removes that local credential. Public remote access, existing Git helpers and separately configured SSH credentials can operate independently.

## Upgrades

**Import from v1** imports known workspaces, exclusions, fetch and pull timestamps, and activity from the local v1 database when present. The app stores its own SQLite database in the user’s application data directory.

A signed installation checks the stable GitHub release feed. In **Settings → App updates**, check, download, and restart to install a new release. You can also install the newer version from the Releases page. Development and preview builds link to Releases for manual download.

## Develop and package

Use Node.js 24.11+ and Git. Run `npm ci`, then `npm start`. The desktop app has no web server. `npm test` exercises Git against disposable local repositories and tests the parallel queue at multiple limits. Run `npm run build` before `npm run test:desktop` to exercise the real Electron window with a temporary user profile.

Run `npm run build` and `npm run package:preview` on Windows or macOS to make a local preview. The packaging script downloads pinned, checksum-verified Git Credential Manager binaries and includes their notices. The **Desktop CI** workflow builds previews as workflow artifacts.

To publish a stable release, set the repository’s macOS signing and notarization secrets (`MAC_CSC_LINK`, `MAC_CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`) and Windows signing secrets (`WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD`). Update the package and lockfile versions, then push a matching stable tag such as `v2.0.1`. The release workflow validates platform signatures and stages complete installer and updater assets before publishing. Keep the same app ID and signing publisher across updates.

### Branding

The [source logo](build/icon.png) was generated with built-in ImageGen from a brief for a dark forest-green rounded-square icon with a mint Git-inspired branching mark, transparent outer canvas and no text. The [UI PNG](build/logo.png), [Windows icon](build/icon.ico) and [macOS icon](build/icon.icns) derive from that image.
