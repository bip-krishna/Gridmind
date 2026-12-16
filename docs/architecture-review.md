# GridMind architecture review

16 December 2026 · Local preview 0.1.0 · Working tree based on `d3ccbf9`

> This review predates the desktop installers. Its findings describe the code tested at that point. See the [desktop build guide](desktop.md) for current packaging and the [release checklist](../README.md#release-checklist) for remaining validation.

## Recommendation

**Keep GridMind local and supervised for now. Hold a stable release until the application can protect its own files, identify the correct project, and recover a run without misreporting its outcome.** In one fixture, the task and its checkpoint still reported success after the process exited with an error. Another agent could use that record to decide what work to skip.

Keep Next.js, the CLI, local SQLite and the two MCP modes. The first architectural change should give one module ownership of a task's outcome. Then move the other shared operations behind similar boundaries. A database replacement would leave the conflicting decisions in the runner, API handlers and clients intact.

| Priority | What the operator can encounter | Evidence | First change |
| --- | --- | --- | --- |
| High · 1 | Local data eligible for Git staging, incomplete commit preview | Git fixtures | Protect the actual store and review the exact commit contents |
| High · 2 | Failed or blocked work recorded as complete | Fixture processes and API handlers | Finalize once per run attempt |
| High · 3 | A restart strands the task or a retry targets the wrong branch | Store reopen and real Git fixtures | Give runs durable owners and verify worktrees |
| High · 4 | An update succeeds but its checkpoint disappears | Injected SQLite failure | Commit the change and its capture request together |
| High · 5 | One repository has two independent histories | Two repositories and an MCP client | Resolve one canonical project before opening it |
| High · 6 | The selected access mode and actual authority differ | Tool discovery and code inspection | Enforce explicit operator, agent and connection permissions |
| Medium · 7–12 | Misleading activity, missing context, rising log costs and upgrade risks | Handler fixtures, measurements and source review | Unify read models, bound workloads and prove recovery |

High findings affect the integrity of work, local data or a user's access decision. Medium findings affect fidelity, scale or maintainability under specific conditions. These are release recommendations for a trusted local developer. Untrusted execution and a hosted service would require a separate design review.

## How the current system fits together

```mermaid
flowchart TB
  Apps["Coding apps"] --> Local["Project MCP · stdio or loopback HTTP"]
  Tunnel["Private tunnel client"] -->|"shared-only stdio"| Local
  Browser["Local browser"] --> Operator["Next.js operator routes"]
  Operator --> Runner["Agent runner"]
  Runner -->|"prompt, scoped API details"| CLI["Agent CLI · checkout or task worktree"]
  CLI -->|"HTTP or optional MCP bridge"| Internal["Internal routes · session policy"]
  Operator --> Terminal["Terminal manager · PTY"]
  Operator --> Git["Git and GitHub adapters"]
  Internal --> Git
  Local --> Store[("SQLite · selected data directory")]
  Internal --> Store
  Operator --> Store
  Runner --> Store
  Runner --> Events["Process-local event bus"]
  Operator --> Events
  Internal --> Events
  Events -->|"persist"| Store
  Events -->|"project SSE"| Browser
  Terminal -->|"separate terminal SSE"| Browser
```

SQLite represents the store selected by each process. For the same project, the dashboard and standalone clients share that file only when they resolve the same directory and project ID. They always have separate in-memory state.

| Path | Ownership and contract |
| --- | --- |
| Setup and storage | [Project resolution](../cli/project.mjs#L6-L50) distinguishes the current workspace from the Git common root. [Dashboard startup](../cli/dashboard.mjs#L43-L92) binds to loopback, sets the database directory before import and seeds the manifest ID. A folder without Git supports standalone memory. |
| Standalone MCP | [Project tools](../src/mcp/project-memory.ts#L37-L112) access memory directly. Each connection gets a session ID for private notes. Stdio defaults to writable. [HTTP](../src/mcp/project-http.ts#L63-L119) defaults to read-only with a project credential, host and origin checks, request limits and a session cap. The [tunnel launcher](../cli/tunnel.mjs#L13-L31) selects shared-only stdio. |
| Managed agents | An operator starts the run. A lead recommends assignments and a parent ID records lineage. [Launch](../src/app/api/projects/[id]/agents/route.ts#L48-L94) resolves a profile and [the runner](../src/lib/runner.ts#L66-L171) claims the task, prepares a worktree and supplies API access. The optional [dashboard MCP bridge](../src/mcp/cli.ts#L15-L32) calls the same internal HTTP API. There is no autonomous scheduler. |
| Browser and terminal | [The control plane](../src/components/control-plane.tsx#L306-L343) combines panel requests with SSE and polling. The [terminal manager](../src/lib/terminal.ts#L128-L208) separately owns local PTYs, browser ownership, history and limits. Terminal sessions are ephemeral. |
| Persistence | [Twelve tables](../src/lib/db.ts#L59-L265) hold project data, sessions, tasks, profiles, handoffs, memory, the capture queue and events. Git holds the actual branches and files. GitHub holds remote issues and PRs. Runner activity, subscriptions, terminal handles and device sign-in attempts live in process memory. |

The [hosted build proposal](gridmind-build-report.md) describes a possible future system. The reviewed application uses lexical ranking, file-backed storage, local processes and optional external integrations. It has no hosted identity service, PostgreSQL cluster, embedding worker or cross-device synchronization.

### What to preserve

- **A useful offline core.** Clients can exchange saved knowledge without a dashboard or a second model call. The six-client bootstrap test passed. [SQLite setup](../src/lib/db.ts#L20-L43) enables WAL, foreign keys and a serialized migration transaction with bounded contention retries.
- **Good foundations for isolation.** [The claim transaction](../src/lib/db.ts#L722-L740) prevents duplicate starts for one task. [The policy snapshot](../src/lib/db.ts#L569-L575) survives profile edits. [Visibility filters](../src/lib/db.ts#L955-L983) run before ranking, and [failed provisioning](../src/lib/runner.ts#L95-L114) stops a task before it can run in the main checkout.
- **Reusable process management patterns.** [The terminal](../src/lib/terminal.ts#L381-L420) has sequence numbers, bounded replay, backpressure and disconnect cleanup. [The adapter interface](../src/lib/agents.ts#L28-L42) separates CLI-specific parsing from orchestration. Both provide useful building blocks for runner improvements.

## High-priority findings

### 1. Local state can enter a Git commit

**Reproduced.** In fresh disposable repositories, a direct read-only MCP start left `.gridmind/gridmind.db` and `project.json` eligible for staging. Configuring Claude Desktop directly left a dummy full desktop-settings backup eligible too. First setup from a linked worktree wrote the ignore rule there while the main checkout held the store. These were dry-run staging checks. They establish potential inclusion, with no evidence of a real leak.

[Store creation](../bin/gridmind.mjs#L38-L55) can run independently of [setup's ignore rule](../cli/setup.mjs#L121-L125). [Setup writes that rule](../cli/setup.mjs#L161-L174) in the active workspace. The store may also hold [desktop backups](../cli/gui.mjs#L159-L170), the [HTTP credential](../src/mcp/project-http.ts#L66-L69) and both the [encrypted GitHub connection and its key](../src/lib/github-connection.ts#L53-L82). Checkpoint filename filtering happens after a commit.

[Dashboard commits](../src/lib/git.ts#L113-L117) and [agent commits](../src/app/api/internal/git/commit/route.ts#L43-L57) stage all changes. In a second fixture, Git reported two changed paths. The [preview](../src/lib/git.ts#L163-L185) showed only the untracked file and omitted the staged addition. The operator therefore sees an incomplete preview of what will be committed.

**Change.** Protect the canonical store on every creation path before writing data. Keep global backups and credentials outside the repository. Use one Git service for both commit paths. Reject tracked or staged GridMind state, account for an existing index, show the proposed files and recheck that selection before commit. Preserve unrelated staging. Test direct startup, linked-first setup, existing staged files and a changed index between review and confirmation.

### 2. Process completion and task completion disagree

**Reproduced.** A worker reported `done` through the status endpoint, then exited with code 9. The session recorded an error, while the task stayed done. An independent exit-7 fixture also retained only a completion checkpoint. In another case, a structured `blocked` result followed by a synthetic Codex `result` event and exit 0 left the task done and produced conflicting checkpoints.

The [status handler](../src/app/api/internal/tasks/[id]/status/route.ts#L62-L89) immediately commits the status and checkpoint. [Transition rules](../src/lib/task-transitions.ts#L16-L28) then prevent the [runner](../src/lib/runner.ts#L379-L415) from correcting a terminal state. The [adapter](../src/lib/agents.ts#L170-L174) maps a result event to done, which [wins over a structured result](../src/lib/runner.ts#L308-L339). A default reviewer can submit a blocked report but lacks `task.update`, so exit 0 can still complete the task. Signal termination also records exit code zero when the code is null.

**Change.** Separate process exit, the agent's report and the operator's task decision. Accept terminal requests as proposals while a child is running. One finalizer should check the current attempt, persist process status and signal, resolve the task, retain the worktree, record the outcome event and enqueue its permitted checkpoint in one transaction. Label agent-authored milestones separately. Make an operator override an explicit, versioned action.

| Input to the proposed finalizer | Recommended outcome |
| --- | --- |
| Nonzero exit or signal after a success report | Failed or cancelled attempt. Preserve the report and suppress automatic success. |
| Exit 0 with an authorized blocked or failed report | Process finished. Task remains blocked or failed. |
| Review-only run or no explicit work outcome | Show the report for review. Require an explicit completion policy before closing the task. |
| Duplicate callback, late result or newer operator change | Preserve the newer decision and avoid duplicate events or captures. |

### 3. A restart can strand a task, and a retry can misidentify its checkout

**Reproduced.** Reopening a store just after a claim left a queued task with a running session, no active runner and a rejected retry. Requeueing a blocked task as todo made it selectable, but the retained worktree caused the new run to fail after claiming the task. In a simulated interruption after Git created branch `/1`, provisioning again reported a ready checkout on `/2` while Git was still on `/1`.

[The runner](../src/lib/runner.ts#L28-L45) tracks activity in a process-local map of booleans. [The dashboard stops HTTP and Next](../cli/dashboard.mjs#L84-L93), and there is no durable process owner, deadline or reconciliation before the next claim. Heartbeats depend on output. [Worktree setup](../src/lib/worktree.ts#L117-L142) rejects retained checkouts and can trust a ready row without checking Git. [Recovery](../src/lib/worktree.ts#L164-L196) chooses a new branch before testing whether the directory is inside any worktree. It can recursively remove an unrecognized directory. That last risk comes from inspection. The fixtures did not attempt data loss.

**Change.** Persist a run attempt with owner, generation, lease expiry, last heartbeat and worktree identity. Renew independently of stdout. Keep live handles for stop, deadline and shutdown. On restart, distinguish another live owner from an interrupted attempt. Verify canonical path, Git common directory, registered checkout, branch and dirty state before reuse. Preserve unknown directories for operator review. Offer resume or a fresh attempt before claiming, with per-project and global process limits.

### 4. The capture queue starts too late to guarantee a checkpoint

**Reproduced.** I made the next queue insert fail in a temporary SQLite database. A dashboard change to blocked returned HTTP 500 but persisted the task. After restoring inserts, repeating the same request returned 200 with zero queue rows and zero memories. The second request saw no status change.

[Task update and publication](../src/app/api/projects/[id]/tasks/route.ts#L95-L109) precede the [queue insert](../src/lib/memory-capture.ts#L8-L22). Once queued, the memory and structured checkpoint are safely written together. [Handoffs](../src/app/api/internal/handoffs/route.ts#L151-L195) also save before capture and generate a fresh ID on each request.

**Change.** Within SQLite, commit the domain mutation, event and capture intent together. Give each operation an ID that survives a retry. Notify subscribers only after commit. For external effects such as Git commits and PRs, record intent first, reconcile using the actual SHA or remote record, and retry only the missing local step. Test failure before enqueue, after commit and during response delivery. Each permitted outcome should produce one recoverable capture.

### 5. One repository can have independent dashboard and MCP histories

**Reproduced.** With a dashboard bound to A, adding repository B through the project handler created a new ID in A's database. An SDK client then successfully saved a shared note in B's standalone store. The dashboard's B context returned zero memories. Opening B through its own launcher uses the correct pairing. The note remained intact.

This [documented compatibility mode](../README.md#L132) is easy to trigger. [The data directory and connection](../src/lib/db.ts#L8-L48) are process-wide. [Add project](../src/app/api/projects/route.ts#L44-L52) assigns a new ID, while [integration commands](../src/components/agent-connections.tsx#L75-L85) select the repository path. The UI explains the distinction [under a disclosure](../src/components/agent-connections.tsx#L160-L164) after presenting the connection commands.

**Change.** In a project-bound dashboard, open B's own dashboard instead of creating a local copy of B. Keep the development catalog clearly labelled. Resolve the canonical Git root, manifest ID and database location together. Show the active source next to the project name. Provide a preview and backup before importing legacy histories. Preserve ID relationships and ask the operator to resolve conflicting records. Test duplicate paths, subfolders, linked worktrees, relocation, two repositories and restart.

### 6. The application's access decisions vary by entry point

**Reproduced.** With writes unchecked, the HTTP command stayed read-only, but the adjacent [downloaded stdio configuration](../src/components/agent-connections.tsx#L82-L89) ignored [the checkbox](../src/components/agent-connections.tsx#L147-L152). SDK discovery with the exported arguments returned eight tools including writes. Explicit read-only mode returned four.

**Code inspection.** The controls below have different scopes.

| Boundary | Current behavior | Required change |
| --- | --- | --- |
| Browser operator | [Middleware](../src/middleware.ts#L3-L13) mostly rejects requests carrying agent bearer tokens. General project routes, including [agent launch](../src/app/api/projects/[id]/agents/route.ts#L48-L56), lack a separate operator identity. [Terminal](../src/lib/terminal.ts#L331-L375) and [integration settings](../src/lib/github-connection.ts#L113-L130) add local request checks. | Keep loopback binding. Establish an operator session through a trusted launcher handoff. Centralize browser origin, authority, CSRF and bounded JSON validation. Authenticate programmatic automation separately. See [OWASP guidance on origin verification](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html#using-standard-headers-to-verify-origin). |
| Managed agents | Profiled tokens expire at session end. [The expiry check](../src/lib/internal-auth.ts#L64-L74) excludes null policies, so ending a run can leave its credential valid. Leads and unprofiled runs use [broad default grants](../src/lib/agent-policy.ts#L51-L57), and [creation returns their token](../src/app/api/projects/[id]/agents/route.ts#L85-L90). | Give every run an explicit policy and expiry. Return safe projections for every browser response. Store token digests and revoke on finalization or lease loss. Migrate legacy automation to explicit, expiring credentials. |
| Local CLI and standalone MCP | [Setup](../cli/setup.mjs#L122-L125) configures the standalone server. [Instructions](../src/mcp/project-memory.ts#L43-L50) ask managed agents to skip it. [Agent spawning](../src/lib/agents.ts#L67-L75) forwards most of the parent environment. Local processes run with the developer's OS access. | Generate each connection from one explicit capability selection. Give managed runs a dedicated configuration and minimal environment. Use a separate OS execution boundary before allowing untrusted workloads. |

These are policy differences in a [documented trusted-local model](subagents.md#L60). This review did not test hostile access. Keep the dashboard private. A worktree isolates branch contents and leaves OS permissions unchanged.

## Reliability, scale and maintainability

### 7. Event history, live updates and the Timeline disagree

**Reproduced with 300 events.** A request after ID 1 returned 101–300. A reconnect after 298 replayed 151–300, with no SSE ID fields. REST returned serialized payloads and `created_at`. SSE returned objects and `ts`. Applying the Timeline's actual slice and sort logic to the REST response selected IDs 201–260, omitting the newest 40. The UI also reads details and times from the SSE shape.

[REST](../src/app/api/projects/[id]/events/route.ts#L15-L18) filters after limiting. [Streaming](../src/app/api/projects/[id]/stream/route.ts#L18-L40) sends a fixed tail. [Timeline](../src/components/panels/timeline-panel.tsx#L40-L75) replaces its state, while [Activity](../src/components/control-plane.tsx#L440-L460) normalizes rows separately. Each opens an additional stream alongside [the nine-second fallback poll](../src/lib/hooks.ts#L68-L96).

The [bus](../src/lib/events.ts#L5-L27) is process-local. [Standalone writes](../src/mcp/project-memory.ts#L93-L106) for notes, settings and decisions update SQLite directly. A separately published checkpoint event also cannot wake subscribers in another process. Reading a shared store on the next request works. A connected badge cannot guarantee current state.

**Change.** Use one typed event representation and one project subscription. Write small events in the same transaction as mutations on all surfaces. Tail SQLite by project and ascending ID, filter before limiting, and support paged catch-up. Use [SSE IDs and Last-Event-ID](https://html.spec.whatwg.org/multipage/server-sent-events.html#the-last-event-id-header), deduplicate on the client, bound slow consumers and signal when a full refresh is necessary. Verify reconnect across more than 200 events and writes from a second MCP process.

### 8. Important handoffs can vanish from a brief while a tool response grows unchecked

- **Omitted blocker.** A valid handoff with 3,000 characters of completed work and a blocker returned 201. The [600-token packer](../src/lib/handoff.ts#L157-L194) counted one candidate and one omission, returning an empty brief. [Launch](../src/lib/runner.ts#L186-L190) and [internal context](../src/app/api/internal/context/route.ts#L83-L115) discard that count. Reserve space for the summary, blockers, next action and an authorized lookup ID. Excerpt large details.
- **Unbounded payload.** Twelve 10,000-character settings yielded 122,973 characters of MCP text, with a 2,000-character brief and 500 estimated tokens reported. [The budget](../src/lib/project-context.ts#L5-L25) covers the brief alone. [Standalone MCP](../src/mcp/project-memory.ts#L69-L75) also sends every setting and eligible decision. [The managed bridge](../src/mcp/tools/read-tools.ts#L55-L62) serializes the full route response. Return compact defaults with source IDs, paginate full details, and measure encoded response bytes separately from estimated tokens.
- **Unresolved decisions.** A newly created [open decision](../src/lib/db.ts#L444-L454) appeared as a maximum-importance constraint in the fixture. [Ranking](../src/lib/memory.ts#L176-L198) includes all decisions except superseded ones. The [dashboard route](../src/app/api/projects/[id]/decisions/route.ts) supports creating and listing. [The test](../tests/memory-regression.ts#L56-L64) supersedes by direct SQL. Define the meaning of open, accepted and superseded. Show status and provenance, and provide an operator action to retire outdated guidance.

### 9. Agent output gets progressively more expensive

[The runner](../src/lib/runner.ts#L238-L258) publishes messages and [concatenates text into a growing session row](../src/lib/db.ts#L708-L717). [Token lookup](../src/lib/db.ts#L598-L603) selects the entire row. [The inspector](../src/components/panels/agents-panel.tsx#L113-L145) fetches the complete selected session on refresh. Output also persists in event payloads. A fixture splitting one structured stdout message around an intervening stderr diagnostic produced corrupt combined text because [both pipes use one buffer](../src/lib/runner.ts#L273-L295).

**Local measurements.** Three fresh SQLite stores on Apple M4, Node 26.8.2, SQLite 3.53.4. Values are medians across runs. Each interval appended 128 chunks of 4 KiB and published one event per chunk. Search used 160-character shared notes matching `release gate`, one warm-up and 11 timed reads at each size. The two workloads ran separately. These are direct function timings.

| Output already stored | Time to append and publish the next 512 KiB |
| --- | ---: |
| 0 | 99 ms |
| 512 KiB | 280 ms |
| 1 MiB | 602 ms |
| 1.5 MiB | 942 ms |

| Visible notes | Median search and brief generation |
| ---: | ---: |
| 100 | 0.20 ms |
| 1,000 | 1.11 ms |
| 5,000 | 5.40 ms |
| 10,000 | 11.50 ms |

The final output interval cost about **9.5 times** the first for the same amount of new text. The 2 MiB run grew logical SQLite pages by 6.25 MiB including events and allocated free space. Search returned 23 notes within 998 estimated tokens at every size. The measurements favor fixing log storage first. They do not establish throughput under concurrent real agents.

**Change.** Decode stdout and stderr separately with bounded streaming UTF-8 decoders. Store sequenced output chunks once, put references in events, project only the fields needed for authentication and fetch the tail incrementally. Give output an explicit retention policy. Keep lexical ranking while measuring concurrent reads and writer latency. [SQLite WAL permits one writer at a time](https://www.sqlite.org/wal.html#concurrency), so bound synchronous work and keep transactions short. [Capture retries](../src/lib/memory-capture.ts#L35-L69) currently scan the project's queue on retrieval. Drain small batches with backoff and surface permanently failing records.

### 10. Deletion and upgrades leave ownership ambiguous

**Reproduced.** Deleting source task A removed a pending handoff to B, while A's session link and task-scoped memory survived. [Task deletion](../src/app/api/projects/[id]/tasks/route.ts#L112-L124) has no active-run or retained-worktree check. [Handoffs cascade](../src/lib/db.ts#L220-L225), but [memory](../src/lib/db.ts#L199-L205) and [session task IDs](../src/lib/db.ts#L115-L118) are ordinary text. A deleted task can therefore lose its only database pointer to a checkout.

**Reproduced.** A disposable database with a synthetic future schema marker of 999 reopened as version 1. [Migration](../src/lib/db.ts#L246-L265) writes the version unconditionally. This demonstrates loss of the marker. The experiment did not simulate a particular future schema.

**Change.** Archive by default. Keep handoffs readable from surviving tasks. Make permanent deletion a separate operation that accounts for runs, references and disk state. Guard newer schema versions before mutation, add ordered migrations and test rollback. Pair the manifest with a consistent [SQLite backup](https://www.sqlite.org/backup.html), exclude reusable credentials, and restore into a separate directory. Verify IDs, foreign keys, memory scopes and worktree associations before switching over.

### 11. The dashboard and GitHub routes infer different versions of the same work

**Reproduced.** A fixture with an active task and a newer todo assigned to the same profile displayed the active agent alongside the newer task and main branch. [Topology composition](../src/lib/topology.ts#L81-L136) picks the session and title independently. [The overview](../src/components/control-plane.tsx#L654-L683) passes the project's branch. Join on the active session's `task_id` and use that task's verified worktree. Distinguish queued assignments, process status and reported work outcome in the inspector.

**Code inspection.** [Dashboard PR creation](../src/app/api/projects/[id]/pr/route.ts#L38-L55) validates refs and checks the push remote when requested. [Internal PR creation](../src/app/api/internal/github/pr/route.ts#L52-L94) accepts a head and links the resulting PR to a task without confirming the head belongs to that task. [Dashboard issue import](../src/app/api/projects/[id]/issues/route.ts#L72-L82) and [agent issue import](../src/app/api/internal/github/issue-to-task/route.ts#L43-L63) both create new task IDs. A repeated import can create duplicate work.

**Change.** Put branch validation, repository identity, task association and retry handling in one GitHub service. Record a stable repository and issue identifier. Reuse an existing import unless a second task is requested explicitly. For PRs, verify the expected head, distinguish partial push success from PR failure, and reconcile an ambiguous response before repeating an external action. Test with a mock that succeeds remotely and then drops the response.

### 12. Passing tests overstate some guarantees

The [integration harness](../tests/run-integration.mjs#L8-L23) uses disposable Git repositories, a local production server, fake agents and real PTYs. That is worth preserving. However, [two lifecycle checks](../tests/stage2-lifecycle.mjs#L205-L210), [finalization checks](../tests/audit-regression.mjs#L200-L205) and [working-directory checks](../tests/stage3-worktree.mjs#L252-L254) assert a constant true. Their names can appear as passing guarantees without exercising the behavior. The failure in finding 2 is an example.

[Packaging](../scripts/package.mjs#L35-L57) stages selected runtime assets and pins key direct dependencies. The three checked-in MCP bundles matched the fresh build byte-for-byte. The integration preflight only checks artifact existence. No GitHub Actions workflow was present in this checkout. The [historical guide](../Detailed_Report.md#L345-L355) also describes token handling that no longer covers both modes. The [tool reference](../Detailed_Report.md#L524) lists 20 managed tools, while [the current bridge](../src/mcp/server.ts#L20-L44) registers 21 including checkpoints.

**Change.** Replace placeholder assertions with deterministic processes that exit, stop, interleave output and fail at known boundaries. Build from a clean checkout in CI, check generated bundle parity, and install the exact artifact under test. Include the minimum supported Node version, native SQLite, optional PTY present and absent, and each advertised OS. Mark the older guide as historical and generate the tool inventory from SDK discovery.

## Recommended architecture and order of work

A source import scan found that **37 of 51 route modules import [the database module](../src/lib/db.ts) directly**, including dynamic imports. The routes comprise 22 project, 23 internal, five integration and one health module. The coupling matters most when a single action touches several records or a process. For example, [generic task updates](../src/lib/db.ts#L505-L559) read and rewrite the entire row without an expected version. [Operator edits](../src/app/api/projects/[id]/tasks/route.ts#L87-L99) can even replace `session_id`. A stale write can overwrite newer ownership. The browser also reconstructs data contracts manually. [The task panel](../src/components/panels/tasks-panel.tsx#L94-L116) converts failed requests into empty results, making an unavailable task board look empty. Keep the last successful data with a visible error and a retry control.

Keep one local application with clear module boundaries. Share application operations between HTTP and MCP while preserving their distinct authority. Start by migrating the operations that can lose work. Simple reads can move later.

| Owner | Responsible for | Acceptance check |
| --- | --- | --- |
| Project resolver | Manifest identity, canonical checkout, store selection, protected paths | Every supported entry point agrees on ID and location. A second project opens its own store. |
| Task and run service | Claim, report, finalize, override, cancel, retry and archive | Conditional writes check attempt and version. A stale actor cannot close a newer run. |
| Process supervisor | Handles, leases, concurrency, stream decoding and shutdown | Kill and restart at each launch phase, including a quiet CLI. No duplicated owner or permanent claim. |
| Memory and handoff service | Visibility, capture, deduplication, decision status and response budgets | A permitted save survives retry. Blockers stay discoverable and restricted text stays out of responses. |
| Git and GitHub adapters | Verified checkout, exact staging plan, branch association and reconciliation | Dirty work survives retry and ambiguous external results are recoverable. |
| Project reads and events | Typed response shapes, cursor replay, bounded lists and diagnostics | A reconnected browser converges to the same state as a fresh read, including writes from a different process. |

**First patch.** Protect the store and correct the exported permissions. In parallel, turn the exit-9 and interrupted-claim fixtures into failing regression tests. Both changes are small enough to review separately.

**Next release candidate.** Implement the finalizer and transactional capture first, then lease recovery and worktree verification. Introduce explicit operator identity and token expiry alongside the project resolver. Prove that a legacy store can be backed up, upgraded and restored without losing another project's history.

**Before expanding usage.** Consolidate events, fix handoff excerpts and decision state, then move output to chunks. Add dashboard diagnostics for active owner, last heartbeat, oldest pending capture, queue attempts, retained checkout size, database busy time and replay lag. [Health](../src/app/api/health/route.ts#L7-L16) currently checks database access, queue count, GitHub configuration and CLI availability. Separate fast readiness from optional integration probes.

**Expansion criteria.** Keep the runner in-process while one local operator owns the dashboard. A requirement to keep agents alive after the dashboard exits would justify a local supervisor process. Cross-device sharing would justify a separately authenticated service with membership, revocation and a clear split between shared data and local execution. Evaluate semantic retrieval only against representative failed searches and scope tests.

## Verification record

Reviewed the supplied GridMind checkout on `main`, including the working changes present on 16 December. Before the report, Git listed 76 tracked changes and 22 untracked entries, including a separate `site-guide/` repository excluded from runtime analysis. This is a working-tree review. A clean checkout of `d3ccbf9` alone would describe different behavior.

| Check | Result |
| --- | --- |
| Source review | TypeScript import scan across 112 source files, targeted reading of routes, CLI, MCP, UI, SQL, adapters, scripts, tests and documentation |
| TypeScript and build | `npm run typecheck` and `npm run build` passed, including both MCP build modes |
| Lint | `npm run lint` completed with 0 errors and 14 unused-variable warnings in tests |
| Unit, CLI and MCP tests | `npm test` passed 86 of 86 across six test-runner groups. The first attempt could not bind loopback in the sandbox. The complete rerun passed with local networking enabled. |
| Integration | `npm run test:integration` passed all 13 suites, subject to finding 12 |
| Distribution | Packaged the fresh build with [the staging script](../scripts/package.mjs) and ran `npm run test:package`. Installation from cached packages into a temporary prefix, setup, port fallback, MCP handoff, relocation and restart without PTY passed. npm warned about install scripts for GridMind and node-pty. |
| Additional evidence | Isolated handler calls, MCP SDK clients, temporary databases, fixture agents, Git worktrees, synthetic output and ranking workloads. Findings marked as inspection are architectural risks inferred from code. |

Builds and tests ran in a disposable copy with the existing dependencies on macOS arm64, Node 26.8.2 and npm 11.19.1. The archive install used the local npm cache. The review did not exercise paid model sessions, live GitHub writes or sign-in, a live private tunnel, browser end-to-end behavior, a fresh registry install, dependency advisory triage, sustained multi-agent load or other platforms. No application code or existing user data was changed.
