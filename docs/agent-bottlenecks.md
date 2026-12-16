# Gridmind agent performance and reliability review

**16 December 2026 · Gridmind 0.1.0 · baseline `d3ccbf9`**

The most urgent remaining work is lifecycle recovery. A dashboard restart can lose the process handle while SQLite still shows a running session. Before relying on unattended runs, add a way to reconcile and stop sessions, and limit the number of concurrent processes.

## Measurements

Local macOS on Apple Silicon, Node 26.8.2, disposable SQLite stores and synthetic CLI fixtures. These are direct function measurements unless indicated otherwise. They exclude model inference and remote service latency.

| Workload | Baseline | Updated | What changed |
| --- | ---: | ---: | --- |
| Rank and pack 10,000 shared notes | 316 ms | 10.5 ms | Filter scopes in SQLite, index existing decisions in memory and count formatted characters incrementally. Both runs returned 23 notes in 998 estimated tokens. |
| Add a 12,000-character setting to that query | 4,007 estimated tokens | 989 estimated tokens | Project settings and ranked notes now share the 1,000-token brief budget. |
| Serialize 250 session rows with 64 KiB output each | 16,498,654 bytes | 56,154 bytes | The list omits prompts and output. The inspector loads one session. The full API response remains available for older clients. |
| Five adapter status calls with 25 ms version stubs | 584 ms | 40 ms | Probe the three CLIs concurrently, share pending calls and cache results for 15 seconds. Probes time out after 2.5 seconds. |
| Write 2,000 output lines and publish their events | 1,621 ms | 124 ms | Comparison of one append per line with batches of 64. The runner batches per actual pipe chunk, so the gain depends on CLI buffering. |
| One overview refresh | 11 fetch calls in the original components | 5 project GETs observed in the browser | Share pending summary, team, task and Git requests. Group related refresh events over 120 ms. |

For memory retrieval, the median of five warm runs with 160-character notes and the query `inspect release check` was 0.24 ms for 100 notes, 1.04 ms for 1,000, 4.95 ms for 5,000 and 10.46 ms for 10,000. The corresponding baseline medians were 3.52, 32.48, 153 and 316.21 ms. Task-only retrieval with 10,000 unrelated shared notes returned zero candidates in 0.57 ms. Timings vary by machine and dataset. The CLI comparison used three cold-cache batches after warming the executables. The append comparison used three fresh sessions per batch size and 256-byte lines, retaining the same 512,000 bytes and 2,000 events.

## Correctness issues addressed

- **Duplicate launches.** Two starts could both claim the same queued task. A conditional SQLite update now claims the task in the session transaction. Simultaneous requests produced one creation and one HTTP 409, with one session owning the worktree.
- **Shared CLI identity.** Two profiles using one CLI previously showed the same active run. The graph, task assignments and runner now use profile IDs. The graph recalculates positions when membership changes.
- **Context leakage across actions.** Result submission, handoffs, Git commits and task completion could all publish to project memory. Session permissions now govern those side effects as well as direct requests. The lead’s backlog no longer duplicates the full project settings.
- **Stale Git state.** A direct file change left the cached repository summary clean until explicit invalidation. The cache now expires after three seconds. The dashboard still needs a refresh to display the next value.

## Remaining work, in priority order

| Priority | Finding and evidence | Recommended next check or fix |
| --- | --- | --- |
| High | [The runner](../src/lib/runner.ts) tracks activity in process memory. There is no dashboard cancellation, restart reconciliation, run timeout or process queue. A stranded running record can keep a task claimed. | Track process ownership and leases, expose stop and retry actions, and test restart during worktree creation and execution. Add per-project concurrency limits. |
| High for untrusted code | CLI processes keep the server user’s OS access. The local dashboard and standalone MCP connections are separate from the scoped API. | Keep usage local and trusted. Require independent operator authentication and execution isolation before allowing untrusted agents or remote operators. |
| Medium | [Session output](../src/lib/db.ts) still grows as one SQLite text value. Events also contain output. The session list is unpaginated and the inspector reads an entire selected log. | Store sequenced chunks once, paginate history, stream deltas and define retention. Test several concurrent long outputs. |
| Medium | [Live updates](../src/app/api/projects/[id]/stream/route.ts) replay the latest 150 events without a resume cursor. In a 300-event test, reconnecting after event 298 replayed 151–300. The [events API](../src/app/api/projects/[id]/events/route.ts) returned only 101–300 for `after=1`. | Emit SSE IDs, honor Last-Event-ID and query by cursor before limiting. Test disconnects spanning more than 200 events. |
| Medium | [Memory ranking](../src/lib/memory.ts) still scores and sorts all visible candidates synchronously. [Handoff retrieval](../src/lib/handoff.ts) can query each source task individually. | Load-test many simultaneous searches and large handoff histories. Consider indexed candidates and batched title lookups while preserving visibility rules. |
| Medium | Task worktrees remain on disk after completion. Concurrent standalone runs use the same project folder. | Display retained worktrees and disk usage, provide explicit cleanup and warn before concurrent runs in one folder. |

## Verification

Run `npm test`, `npm run typecheck`, `npm run lint`, `npm run build` and `npm run test:integration`. For the focused production-route test use `npm run test:integration -- --suite subagents` after building. [Access tests](../tests/agent-access.ts) cover route permissions and implicit writes. [Launch tests](../tests/subagents.mjs) inspect prompts delivered to fixture CLIs, concurrent claims, profile changes, parent links and project boundaries.

Desktop and narrow-screen browser checks used a disposable Git fixture and simulated CLI responses. Live paid model sessions, external GitHub actions, long-duration load and other operating systems were outside this check.
