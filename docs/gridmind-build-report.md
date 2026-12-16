# GridMind build report (historical proposal)

7 November 2026 · Repository baseline `cb198ae`

> This document describes an earlier proposal. Gridmind currently stores project memory on one device. Cross-device sync and hosted sign-in are outside this preview. See the [current installation guide](../README.md#install) for working setup instructions.

## Product target

A developer runs one command inside a Git checkout, signs in through the browser, and selects a GridMind project. The CLI links that checkout to the project. OpenCode can then look up project context or save a handoff. The same records appear in ChatGPT after the user connects the GridMind plugin and selects the same project.

```sh
npx @gridmind/cli@latest init
```

This is the proposed release command. The package scope, package name, and service domain still need to be secured. A clean install requires a supported Node/npm runtime and Git. It needs no GridMind source checkout, local Next.js build, database install, or manual token extraction. Browser sign-in and ChatGPT’s own plugin connection are part of first use. OpenCode is required only when connecting OpenCode.

**What sync means.** GridMind shares saved project knowledge, decisions, task status, and handoffs. A write in one client becomes visible on the next authorized read in another. Dashboard clients can also receive live updates. Each assistant chooses when to call tools, so opening a chat alone does not guarantee context injection. Personal chat history, model state, local working files, and unsaved conversation text are outside this sync contract. Agents can explicitly save a useful summary into the shared project.

## Architecture

```mermaid
flowchart LR
    C[ChatGPT plugin] --> M[Authenticated remote MCP]
    O[OpenCode and compatible clients] --> M
    S[Stdio clients] --> B[GridMind npm bridge]
    B --> M
    L[GridMind CLI] --> A[GridMind API]
    D[Next.js dashboard] --> A
    M --> P[Shared authorization and project services]
    A --> P
    P --> DB[(PostgreSQL and pgvector)]
    W[Embedding worker] --> DB
    W --> E[Approved embedding provider]
```

Use a hosted HTTPS endpoint and managed PostgreSQL for the default onboarding flow. Each user links to one canonical project, which gives clients on different devices the same data and keeps database provisioning out of installation. A self-hosted installation can use the same server and its own database. A private ChatGPT deployment can evaluate OpenAI Secure MCP Tunnel where available. Tunnel setup requires separate OpenAI organization and workspace permissions. [OpenAI Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels)

## Build scope

| Workstream | What to build | Release gate |
|---|---|---|
| CLI and npm package | Add a compiled `gridmind` executable with `init`, `status`, `doctor`, and `mcp stdio`. Make `init` detect the Git root and optional remote, open browser sign-in, offer create/link, and write a small project-ID configuration containing no secrets. If OpenCode is present, offer to add the MCP entry with user consent. Preserve unrelated config and make reruns idempotent. Provide a headless/manual connection path. Publish the CLI separately from the private Next.js application, with a `bin` entry, package allowlist, tested Node range, and prebuilt JavaScript. | Install from a packed tarball on a clean macOS, Linux, and Windows matrix. No repo clone, compilation, or native database dependency on the client. Re-running init leaves a single project link and connector entry. [npm exec and npx](https://docs.npmjs.com/cli/v11/commands/npx/) |
| Identity and project access | Replace dashboard-wide trust with authenticated users, memberships, and explicit project permissions. Use OAuth for remote MCP and short-lived task-bound credentials for runners. Bind every read and write to the authenticated principal. Derive project access server-side even when a project ID comes from a tool argument. Keep secrets in OS credential storage where available. Remove raw session tokens from responses and isolate the worker environment. | An unrelated account, a restricted task worker, and a revoked credential are denied across API, MCP, search, and events. |
| Remote MCP and client onboarding | Add `/mcp` using the SDK’s Streamable HTTP transport. Reuse the existing tool schemas where compatible, but route tool calls through the shared service layer and authorize per request. Start with project discovery, context, search, and handoff reads. Add scoped writes after read isolation and retry behavior pass. Keep stdio as a small bridge for clients that launch a command. | ChatGPT and OpenCode discover tools, link the intended identity, resolve the same project, and complete an authorized tool call. [MCP transports](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) |
| Shared data and sync | Move projects, memberships, context entries, tasks, memories, decisions, handoffs, and events into PostgreSQL. Add transactional writes, version fields for mutable records, idempotency keys for retried writes, and a durable event log with cursor-based replay. Let each successful save return its stable ID and version. Concurrent edits with a stale expected version return a conflict. | Replaying a save creates one record. A restarted server retains data. A reconnecting dashboard resumes from its cursor, and the next authorized read in any client sees the latest committed version. |
| Semantic retrieval | Add pgvector alongside PostgreSQL full-text search. Save embedding jobs in the same transaction as eligible content changes. Track source revision and model version, and make indexing retries idempotent. Use SQL visibility and archive filters, retrieve bounded lexical and vector candidates, then combine ranks and pack a token-limited brief. Return source references and keep exact lookups for keys and IDs. | Search finds a paraphrased decision and an exact file path. Edits and archives immediately exclude outdated candidates. Lexical reads continue during an embedding outage. [pgvector hybrid search](https://github.com/pgvector/pgvector#hybrid-search) |
| Runtime and operations | Add liveness and database readiness, a bounded pool, query deadlines, structured errors, and metrics for pool wait, retrieval latency, and indexing lag. Batch agent output, paginate session summaries, and use one shared dashboard event stream. Deploy schema migrations ahead of new server code. Back up and verify restore procedures. | DB restart yields a bounded retryable error and recovers without manual restarts. The embedding queue catches up after provider recovery. Measure p95 latency and throughput against the existing implementation. [Node PostgreSQL pooling](https://node-postgres.com/apis/pool) |

## Integration contract

| Surface | User connection | Initial support |
|---|---|---|
| ChatGPT | Add a GridMind custom MCP plugin pointing to the hosted endpoint and complete OAuth. This depends on the account and workspace allowing custom MCP plugins. General distribution is a separate release milestone. | Project selection, context and handoff reads, followed by explicitly requested memory and handoff writes where the surface permits. Validate tool authentication metadata, discovery, OAuth callback, and write confirmations in ChatGPT. [Connect and test in ChatGPT](https://developers.openai.com/plugins/deploy/connect-chatgpt) · [ChatGPT plugin authentication](https://developers.openai.com/plugins/build/auth) |
| OpenCode | Register the remote URL and sign in. The installer can offer a version-tested config entry. Use the current config schema and detect existing entries. | Same project tools as ChatGPT. Offer the stdio bridge for deployments that need a locally launched MCP process. [OpenCode MCP configuration](https://opencode.ai/docs/mcp-servers/) |
| Other MCP clients | Prefer remote Streamable HTTP with OAuth. Use the npm stdio bridge where the client launches a local command. | Certify each client and version for discovery, login, read, write, and reconnect before claiming compatibility. |
| Tools without MCP | Use the authenticated GridMind API or CLI. | Publish the API contract and example commands. Native integration can be added per client. |

Keep project identity independent of Git remote URLs. Two tenants can use the same repository, and a fork or renamed remote should not change membership or silently link a checkout. Remotes can suggest a project, but the saved project ID and server authorization decide the target. In ChatGPT, show the active project and ask the user to select one when it is ambiguous.

## Implementation order

1. **Close the trust gaps.** Start with `src/app/api/projects`, `src/lib/internal-auth.ts`, and `src/lib/runner.ts`. Protect the dashboard, stop returning bearer tokens, and fail a task launch if worktree setup fails. The current server has process-local runner and event state. Keep filesystem and Git execution on a developer machine or dedicated worker. Do not expose the existing Git write, PR creation, or agent launch tools through the first hosted connector.
2. **Build a read-only vertical slice.** Introduce async project services around the current data-access responsibilities in `src/lib/db.ts`. Implement project membership, hosted PostgreSQL, and remote MCP using `src/mcp/server.ts` as the starting point. Connect both clients to one fixture project and read the same context record. This proves the OAuth and client compatibility before building the full installer and vector index.
3. **Deliver the one-command CLI and two-way writes.** Implement browser linking and diagnostics. Move context and handoff writes through the same authorization and transaction path. Persist events and make repeated writes safe. Ship lexical retrieval with bounded results as the baseline.
4. **Migrate existing projects and add embeddings.** Build an explicit SQLite import using a consistent backup. Preserve record IDs and ownership after mapping users to memberships. Import in a dry run first, verify counts and relationships, and issue fresh credentials. For cutover, pause writes, complete the import, switch clients to the hosted project, and keep the backup and rollback procedure. Backfill vectors in batches with progress reporting and keep lexical reads available throughout.
5. **Test distribution and operating limits.** Publish first to a prerelease channel. Run clean-machine installs and test actual ChatGPT and OpenCode connections with fixture data. Verify permissions, reconnection, process restarts, PostgreSQL recovery, archive and edit propagation, and embedding-provider failure. Establish latency and retrieval-quality targets from the baseline, then record what meets them.

## First release acceptance test

1. On a clean developer machine with Node, npm, and Git, run the proposed `npx` command inside a repo, link a GridMind project, and connect OpenCode.
2. Save a handoff from OpenCode. Connect ChatGPT, select the same project, and retrieve the handoff by its stable ID or a paraphrased search.
3. Save a decision from ChatGPT on a write-enabled workspace and retrieve it from OpenCode. Verify the dashboard shows both writes and identifies their sources.
4. Repeat a request after a simulated network interruption. Verify one record exists. Archive it, and verify both clients exclude it from subsequent search.
5. Repeat reads as an unrelated user and a task worker without access. Both must be denied. Restart PostgreSQL and separately disable embeddings to verify the intended failure and recovery paths.

## Decisions needed before implementation

- **Hosting and ownership.** Choose who operates the HTTPS service, PostgreSQL, OAuth issuer, and npm scope. The default recommendation is a managed service with one database and a separate embedding worker.
- **Embedding data policy.** Decide which content classes may leave GridMind for embedding. Start with approved project-shared content and keep private material lexical-only until a provider or local embedding path is approved.
- **ChatGPT rollout.** Identify the target workspace and verify that it can add the custom MCP plugin and use writes. Treat marketplace or broader distribution as a later release decision.

This report specifies the proposed build. The npm command, hosted endpoint, account permissions, and cross-client sync still need implementation and end-to-end validation.
