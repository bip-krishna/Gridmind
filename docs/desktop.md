# Gridmind desktop builds

[Install and first run](../README.md#desktop-app)

The Electron window runs the existing dashboard. A separate bundled Node.js binary starts the dashboard on a loopback port and launches project memory for external applications. This lets an MCP client continue to use its project after the window closes. The wizard stores up to eight recent project paths in the current user's Gridmind settings. Project memory stays in the repository’s local `.gridmind` folder. There is no cross-device sync.

## Build requirements

Use the repository’s Node.js version and run `npm ci` with optional dependencies. Run `npm test` for local project and client fixtures. Both desktop scripts build the Next.js application and the MCP bundles first. The first run downloads pinned Electron and Node.js binaries, verifies SHA-256 digests, and stores build inputs under `.test-build/desktop-cache`. Reserve several GB for the dependencies, downloads, unpacked application and installer.

| Target | Build | Output |
| --- | --- | --- |
| Apple Silicon on macOS | `npm run desktop:mac` | `releases/Gridmind-0.1.0-arm64.dmg` |
| Windows x64 with NSIS 3 | `npm run desktop:win` | `releases/Gridmind-Setup-0.1.0-x64.exe` |

The unpacked app normally goes in `.test-build/desktop`. To use another volume for staging, set `GRIDMIND_STAGE_DIR` to a dedicated build directory for both packaging and `npm run test:desktop`. Packaging replaces the target's existing unpacked app in that directory. The installers still go in `releases/`.

The macOS script uses the system `tar`, `codesign` and `hdiutil` tools. On Windows, install NSIS 3, put `makensis.exe` on PATH or set `$env:MAKENSIS = 'C:\Program Files (x86)\NSIS\makensis.exe'` in PowerShell. A Mac can cross-package the Windows installer with a native `makensis` and its NSIS resources. Set `MAKENSIS` and `NSISDIR` when they are outside the standard install location.

Run `npm run test:desktop` on the target OS after packaging. The smoke test starts the staged executable with a disposable user profile and Git repository, substitutes the folder dialog selection, checks preview and client setup, opens a dashboard, verifies loopback access controls and saves a checkpoint with the app closed. It reopens the app and reads the saved checkpoint. This test does not require an AI account. Also check the actual OS install, update, uninstall and live client trust flow before distributing a release.

## Packaging boundaries

The app includes a local wizard, the runtime files from the npm archive and production dependencies selected for the target architecture. The wizard runs with a sandboxed preload restricted to project operations. The dashboard gets a separate session without that bridge. A random per-launch credential stays between the desktop host and the dashboard. Managed agents use their scoped API tokens. Desktop access does not sandbox agent CLIs or shells.

These builds are local previews. Publisher signing, macOS notarization and automatic update distribution are not configured. No installer is published by the build commands.
