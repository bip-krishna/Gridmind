# Gridmind

**Shared project memory and a local dashboard for AI coding agents.**

Save decisions and findings once so another coding agent can pick them up. Use the dashboard when you also need to track tasks, run agents, inspect Git changes, or hand work off to another session.

[Install](#install) · [Share project memory](#share-project-memory) · [Use the dashboard](#use-the-dashboard) · [Release checklist](#release-checklist)

**v0.1.0 · Local preview · Desktop, CLI and source builds**

![Gridmind project overview showing next steps, agent roles, and recent activity for a demo repository](docs/images/dashboard-overview.png)

## Install

### Desktop app

Install **Git** and have a local Git repository ready. The desktop app includes Node.js and the dashboard. You can install and sign in to your coding apps separately.

Download [v0.1.0-preview.1](https://github.com/bip-krishna/Gridmind/releases/tag/v0.1.0-preview.1) and [verify the SHA-256 checksum](https://github.com/bip-krishna/Gridmind/releases/download/v0.1.0-preview.1/SHA256SUMS.txt). The [desktop build guide](docs/desktop.md) explains how to produce both installers from this checkout.

| Platform | Installation |
| --- | --- |
| [Apple Silicon Mac · DMG](https://github.com/bip-krishna/Gridmind/releases/download/v0.1.0-preview.1/Gridmind-0.1.0-arm64.dmg) | Open the disk image, drag **Gridmind** to **Applications**, then launch the installed app. |
| [Windows x64 · EXE](https://github.com/bip-krishna/Gridmind/releases/download/v0.1.0-preview.1/Gridmind-Setup-0.1.0-x64.exe) | Run the installer. It creates a per-user app and shortcuts. |

These are preview builds. The Mac app has an ad hoc signature and has not been notarized. The Windows installer is unsigned. Its contents were verified, but installation and launch on Windows remain untested. Operating systems or organization policies may restrict unverified apps. Use builds from a trusted source.

1. Choose your project folder. Gridmind detects supported apps and existing configuration.
2. Select the integrations you want. **Clear selection** gives you a dashboard without adding app integrations. Deselecting a client preserves its existing settings.
3. Review proposed files and any conflicts, then choose **Set up project** and **Open dashboard**.
4. Reopen your coding apps and approve the project’s MCP connection. Detection alone cannot confirm that a client is connected.

Use **Project → Switch Project** to return to recent folders or change app settings. Finish active runs and shells before closing a dashboard. External MCP sessions use the installed runtime independently of the desktop window. Keep the app at its installed path. If you move it, open **Set up apps** for each affected project to refresh the paths.

![Gridmind setup with Claude Code selected for a sample project](docs/images/desktop-setup.png)

Updates are manual. Close Gridmind and dependent MCP clients before replacing the app. Removing the app leaves project data and client files in place. Remove obsolete MCP settings before uninstalling. See the [desktop build guide](docs/desktop.md) to build the installers locally.

### Command-line alternatives

For the archive or source options below, use **Node.js 22 or newer** with npm. Project memory also works in ordinary folders. The dashboard requires Git. The desktop installers do not add a global `gridmind` shell command.

### With the installer archive

Copy `gridmind-0.1.0.tgz` to the device. Run the first command from the folder containing the archive. npm downloads the runtime dependencies. Then run setup inside the Git repository you want to work on.

```bash
npm install --global ./gridmind-0.1.0.tgz
cd /path/to/your-project
gridmind setup
```

Gridmind configures project memory, checks the client settings and opens your repository in the local dashboard. Reopen your coding app and approve its project trust prompt. Press **Ctrl+C** to stop the dashboard. Run `gridmind dashboard` in that repository to reopen it.

### With a source checkout

From the Gridmind checkout, run one command and enter your project folder when prompted.

```bash
npm run setup
```

To supply the folder directly, use `npm run setup -- --project "/path/to/your-project"`. First use installs dependencies and builds the dashboard automatically. Keep the checkout in place because your client settings point to its launcher. Replace `gridmind` in the examples below with `node bin/gridmind.mjs` from the checkout.

### Choose what to set up

| Goal | Run in your project |
| --- | --- |
| Preview the files Gridmind would change | `gridmind setup --dry-run` |
| Configure only Codex and Cursor | `gridmind setup --clients codex,cursor` |
| Add Claude Code without starting a dashboard | `gridmind setup --clients claude --no-dashboard` |
| Use the dashboard without opening a browser | `gridmind dashboard --no-open` |
| Pick a specific dashboard port | `gridmind dashboard --port 4100` |
| Check settings or recent connections | `gridmind doctor` or `gridmind connections` |

By default setup covers Codex, Claude Code, Cursor and OpenCode. Selecting clients leaves the other clients alone. If you only need saved context, add `--no-dashboard` to setup. For scripts that consume JSON, `gridmind init` still works and accepts `--clients` and `--dry-run`.

### Prepare an archive for another device

Run `npm ci` once in a fresh Gridmind checkout, then `npm run package`. Copy the resulting `releases/gridmind-0.1.0.tgz` to the other computer. It includes the built dashboard and both MCP modes. The private package is distributed locally. It does not contain project data, install a Node runtime or sync memory across devices.

Install the new archive over an existing installation to update it. Rerun setup in each project if the Node, Gridmind or repository path changed. Setup refreshes recognized generated paths and reports custom settings that require manual review. The optional browser terminal depends on `node-pty`, which may need native build tools on Linux. Other features can run without it.

## Share project memory

Setup writes project MCP settings, client guidance and a Git ignore rule for `.gridmind/`. It backs up changed files under `.gridmind/backups/`. Generated settings contain machine-specific paths. Review them before committing.

| Client | Setup |
| --- | --- |
| Codex CLI, desktop, and IDE | `--clients codex` prepares `.codex/config.toml`. Open the project and approve its trust prompt. |
| Claude Code and the current VS Code Copilot harness | `--clients claude` prepares `.mcp.json`. Approve the connection in the client. |
| Cursor | `--clients cursor` prepares `.cursor/mcp.json`. Enable the project server. |
| OpenCode | `--clients opencode` updates the project's OpenCode config. |
| Claude Desktop | `gridmind gui claude-desktop` updates app settings. Add `--dry-run` to preview. |
| ChatGPT desktop local sessions, ChatGPT web, and other HTTP clients | Follow the app-specific steps in the [GUI and MCP setup guide](docs/gui-mcp-integration.md). |

### Save a checkpoint for the next agent

Gridmind keeps two kinds of checkpoints in the project’s local database. **Memory → Checkpoints** shows the shared ones. Open **Checkpoint details** for the supporting information.

- **Agent-written** checkpoints summarize verified work, findings, decisions, files, commits, blockers and next steps. A connected app can call `gridmind_checkpoint` at a milestone, when blocked or before stopping. The existing agent writes the text. Gridmind ranks the saved facts for retrieval without calling a separate model or summarizing entire transcripts.
- **Automatic** checkpoints record a task becoming done, blocked or failed, and successful commits made through Gridmind. A commit record includes its subject, SHA and up to 20 filtered filenames when available and permitted. Gridmind does not monitor arbitrary shell commands or read file contents for this feature.

For an existing installation, update the archive or checkout, run `gridmind setup --no-dashboard` in the project and restart the connected apps. Use the same `--clients` selection as before to update only those clients. Reopen the dashboard to load the new version.

Try asking Claude Code, “Save a shared Gridmind checkpoint with what you verified, what is blocked and what the next agent should do.” Then open Codex in the same project and ask, “Read the latest Gridmind context and search for the blocker before continuing.” An example tool call would use the following arguments.

```json
{
  "summary": "The OAuth callback verifies state.",
  "status": "blocked",
  "findings": ["Callback tests pass locally."],
  "files": ["src/auth/callback.ts"],
  "blockers": ["The staging redirect URL is missing."],
  "next_steps": ["Register the staging URL and rerun the sign-in check."]
}
```

External agents decide whether to call the tool. Verify that the checkpoint appeared before relying on it. Standalone writable clients default to `project_shared` and can choose `agent_private` for a connection-local note when supported. A read-only client cannot save checkpoints. Dashboard agents follow their [profile permissions](docs/subagents.md). A checkpoint records decisions as notes. Use the decision log for formal project decisions.

Keep credentials, personal information, transcripts and hidden reasoning out of checkpoints. Filtering catches some common credential patterns and cannot guarantee removal. The database stays on this device. Your coding client may send retrieved text to its model provider.

### Verify the first handoff between clients

1. Reopen your coding client in the initialized project. Ask it to call `gridmind_get_context` and confirm the project it returns.
2. Ask the client to save a shared note via `gridmind_record_memory`, for example, “Run the docs build and link checker before opening a pull request.” Use the `project_shared` scope.
3. Open a second client in the same project and ask it to retrieve the note with `gridmind_search_memory`. Use `gridmind connections` to inspect the clients that have registered.

Clients read and write saved Gridmind records. Shared notes appear on the next read, and private notes are scoped to their MCP connection. The store lives at `.gridmind/gridmind.db` in the project. Linked Git worktrees share the main checkout's store after you initialize the client settings in each worktree.

## Use the dashboard

Open a project in the desktop app, or run `gridmind dashboard` with the CLI in an initialized Git project. The CLI server listens on `127.0.0.1` and chooses an available port if 3000 is busy. The link opens the same project ID and database that your MCP clients use. No manual database path or second project entry is needed.

| To… | Open… |
| --- | --- |
| Keep important instructions and decisions available | **Memory** for project context and shared records. |
| Track a piece of work | **Tasks → New task**. Add a description, pick a priority, and assign an agent when ready. |
| Delegate work and inspect output | **Team setup → Add subagent** to configure a worker or reviewer, then **Agents → Run agent** to start it. You can also open a lead session and choose **Delegate to subagent**. [How profiles work](docs/subagents.md) |
| Work interactively in the repository | **Terminal → New shell**, or launch an installed OpenCode, Codex, Claude Code, or Hermes CLI. Use **Stop terminal** to end a session. |
| Continue work from another task or agent | **Handoffs** to inspect the summary, commit, blockers, and next steps. Use **Repository** to review branches, commits, and diffs. |
| Import issues or open a pull request | **Apps & integrations → GitHub** to connect an account, then the project's **GitHub** tab to link a repository, import an issue, or review the PR head and base branches. |

### Choose what a subagent can see and do

In **Team setup**, give the subagent a name, CLI and role. Choose **Prompt only**, **Assigned task** or **Project** context. Check the Gridmind API actions you want to allow. For example, a reviewer can inspect Git changes without permission to commit or publish project memory.

In **Tasks**, assign work to the saved name. When you select that task in **Agents**, Gridmind selects the matching profile and creates a task worktree for the run. Without a linked task, the CLI runs in the project folder. You start each session explicitly. Profile changes apply to future runs.

These controls govern the context Gridmind supplies and the authenticated agent API. The CLI still has your operating system access. See [permission details and limitations](docs/subagents.md) and the [performance review](docs/agent-bottlenecks.md).

![Gridmind browser terminal running Git commands inside the demo repository](docs/images/dashboard-terminal.png)

GitHub is optional. For issue imports and PRs, connect a fine-grained token with access to the selected repository, **Issues** read access, and **Pull requests** write access if you plan to open PRs. For browser sign-in, use a GitHub OAuth app with device flow enabled and set its public `GITHUB_CLIENT_ID` in `.env.local`. Use [`.env.example`](.env.example) as the template.

> **Local access.** Keep the dashboard bound to loopback. The browser terminal and agent processes run with the server user's OS permissions. Git worktrees separate checkouts and branches. Use the documented private MCP tunnel route for eligible ChatGPT web connections.

**Existing dashboards.** The development server (`npm run dev`) still uses the Gridmind checkout’s database by default. **Add project** only needs the repository path and infers the name. Projects added there share that dashboard’s database. Use `gridmind dashboard` inside an initialized repository to view its own memory. Existing records stay in their original databases.

<details>
<summary>See the shared memory screen</summary>

![Gridmind shared memory showing saved context, decisions, and notes for the demo repository](docs/images/dashboard-memory.png)

</details>

## Release checklist

The current preview has a working local app. The first stable release should prove that a new user can install it, retain their data through an upgrade, and complete the advertised workflows. Hosted operation and semantic search can follow as separate releases.

| Priority | Work remaining | Done when |
| --- | --- | --- |
| Before stable release | **Package and publish.** Confirm the npm package name, add the repository license and package metadata, and set up a tagged release workflow. | A clean machine installs from the published artifact and completes `gridmind init` without a checkout. |
| Before stable release | **Triage dependency advisories.** Review the clean-install audit, update affected dependencies, and rerun the install, build, and integration checks. | Critical and high findings affecting shipped code are resolved or have a documented mitigation and owner. |
| Before stable release | **Verify supported platforms in CI.** Cover native SQLite, the dashboard build, and PTY startup, resizing, and cleanup on each advertised OS and architecture. | A documented CI matrix passes install, build, smoke, and integration checks on every supported target. |
| Before stable release | **Verify live client and GitHub workflows.** Exercise local coding apps, Claude Desktop, an eligible ChatGPT tunnel, and a disposable GitHub repository. | Two real clients exchange a shared note, GitHub sign-in and issue import work, and an operator can open a PR from a task branch. |
| Before stable release | **Prove upgrade and recovery behavior.** Add repeatable backup and restore instructions, test legacy databases, and verify failure recovery during worktree provisioning and agent or terminal shutdown. | Upgrade and restore preserve tasks and memory, and interrupted runs leave a clear, recoverable state. |
| After local release | **Evaluate semantic retrieval.** Add a versioned embedding pipeline and benchmark hybrid retrieval against the current keyword search if results justify it. | Relevance improves on representative queries, privacy scopes hold, and keyword search remains usable while indexes rebuild. |
| After local release | **Design authenticated remote collaboration.** Define multi-user authorization, cross-machine storage, and execution isolation before offering hosted operation. | Authorized teammates can share project records across machines and cannot read other projects or launch processes outside their authorized environment. |

## Development checks

```bash
npm test                  # Unit, CLI, GitHub, and MCP fixtures
npm run typecheck         # TypeScript
npm run lint              # ESLint
npm run build             # Production app and both MCP bundles
npm run test:integration  # Disposable local server, Git repos, and real PTY fixtures
npm run package           # Production archive for another device
npm run test:package      # Install into a temporary prefix, save a note, reopen the dashboard
```

The automated suites use fixture agent processes and mocked GitHub responses. Live app authorization, paid model runs, and live GitHub PR creation are release acceptance checks.

[GUI and MCP setup guide](docs/gui-mcp-integration.md) · [Original architecture and dashboard MCP reference](Detailed_Report.md)
