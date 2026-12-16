# Running subagents in Gridmind

A subagent is a saved worker or reviewer for one dashboard project. It has its own CLI, name, context level and API permissions. You can use the same CLI for multiple profiles.

## Try a review

1. Open **Team setup → Add subagent**. Choose a CLI you have installed. Name the profile **Quality review** and choose **Reviewer**.
2. Keep **Assigned task** and **Inspect Git changes and history**. Leave **Commit worktree changes** and project writes off. Save the profile.
3. Create a task in **Tasks**, assign it to **Quality review**, and add the review criteria.
4. Open **Agents → Run agent** and select the task. Check the selected profile and grant summary, enter the review prompt, and launch. The task runs in a dedicated Git worktree. To run in the project folder, select the profile and leave the task blank.
5. To record delegation, open a lead session in **Agents** and choose **Delegate to subagent**. Select a profile and provide the child’s own prompt. Open either session to follow the link to the other.

The lead can propose assignments. The operator starts each run. A lead session can have multiple children, and only a lead can be the parent. The link carries no transcript, private notes or tokens. A child has its own process and session. A task already owned by a running session cannot be launched a second time.

## Context and API access

| Level | What Gridmind supplies and allows the session to retrieve |
| --- | --- |
| **Prompt only** | Operator prompt, run identity and reporting instructions. Gridmind withholds the task text, handoffs, memories, project settings and decisions. |
| **Assigned task** | Adds the linked task, its handoffs, task memory and the current session’s private memory. With no task, only this session’s private memory is available. |
| **Project** | Adds shared project memory, project settings and decisions. Other tasks’ private context and other sessions’ private notes remain excluded. |

The runner supplies excerpts. The memory brief shares an estimated 1,000-token budget between project settings and ranked records. The linked task excerpt and handoffs have separate limits. The budget applies to the brief and does not cap the model’s context window, the operator prompt or every structured API response.

Workers default to assigned-task context, task updates and Git inspection. Reviewers default to assigned-task context and Git inspection. All profiles can report progress and their own result. The runner still records process and linked-task lifecycle changes. Changing the role never grants an action that is absent from the saved policy.

| Permission | What it allows through the agent API |
| --- | --- |
| `task.update` | Update the linked task’s status and description. |
| `memory.write` | Create, edit and archive records in visible scopes. Only Project permits shared captures from results, handoffs, commits or task completion. |
| `handoffs.write` | Send a handoff from the assigned task to a task in the project or accept an incoming handoff. |
| `context.write` | Change project settings, including the automatic latest-commit entry. Requires Project. |
| `decisions.write` | Publish project decisions directly or through a result. Requires Project. |
| `git.read` | Inspect the linked task’s Git status, branches, log and diff. |
| `git.commit` | Stage and commit changes in the linked task’s worktree. |
| `github.read` | Read issues for the configured GitHub repository. |
| `github.import` | Create a task from a known issue. With no issue read grant the response contains only the task ID and issue number. |
| `github.pr` | Open a pull request in the configured repository. |

Prompt only disables the first five grants. Git and GitHub grants are independent of Gridmind memory access. Lowering context clears incompatible grants. Explicit handoffs and shared notes can contain whatever their authors wrote. Review the content you share.

## Checkpoints and permission boundaries

The runner asks agents to report concise, verified outcomes at meaningful milestones and when stopping. Dashboard agents can call `gridmind_checkpoint` through the authenticated MCP bridge or `POST /api/internal/checkpoints` with the same [checkpoint fields](../README.md#save-a-checkpoint-for-the-next-agent). The server takes identity and task assignment from the session. Checkpoint status describes progress and does not change the task state. A final result submitted to `POST /api/internal/sessions/{id}/result` with a summary also produces a checkpoint when permitted. Send each update once through the appropriate path.

| Profile | Where the update goes |
| --- | --- |
| Prompt only or no memory write permission | The agent can report results to the operator. No checkpoint is published. |
| Assigned task with memory write permission | The assigned task’s memory. Without a task, explicit checkpoints can only be private to the session. |
| Project with memory write permission | Shared project memory by default. The tool can request a narrower scope. |

Automatic task transitions and Gridmind commits use the same grants for managed runs. File lists on automatic commit checkpoints require Git read access. Operator actions use project scope. The shared Memory view excludes private and task-only records. The decision log requires the separate `decisions.write` grant, including decisions submitted with final results.

Retry the same checkpoint in the same session if confirmation is interrupted. Gridmind reuses its record ID and retries pending writes on memory retrieval. The ranked text and dashboard details are stored in one transaction. The next agent sees eligible records on its next read, subject to relevance and the context budget.

## Changes, scope and compatibility

Each launch saves the profile ID, name, role, CLI and permissions with the session. Edits affect future launches. Removing a profile clears its task assignments and retains existing sessions. It does not stop running processes. A scoped token expires when the session ends. Old worker and reviewer configurations without saved policies use the role defaults on their next launch. Basic and lead runs retain their existing role access.

**Use trusted CLIs and projects.** The checks apply to the authenticated dashboard agent API, including calls from its MCP bridge, and the context assembled by the runner. The local operator dashboard, a separately configured standalone memory MCP server, shell commands, filesystem access and external account credentials are separate access paths. A worktree separates files and branches. It provides no OS sandbox. Use a separately isolated environment if you require filesystem or network enforcement.

## Local API

Create a profile with `POST /api/projects/{projectId}/agentsetup`. Update it with `PATCH` and an `agentId`. Send the entire policy when changing access.

```json
{
  "name": "Quality review",
  "agent_type": "codex",
  "role": "reviewer",
  "policy": { "context_level": "task", "permissions": ["git.read"] }
}
```

Use `agent:<profileId>` as the task’s `assigned_agent`. Send `agentConfigId` and `prompt` to `POST /api/projects/{projectId}/agents`, optionally including `taskId` and `parentSessionId`. An assigned profile is resolved server-side even if the request omits the profile ID. Changes to its role or permissions go through Team setup. Run requests cannot override them.

Use `GET /api/projects/{projectId}/agents?summary=1` for the list and `?sessionId=<id>` for one run. The spawned CLI receives its own token through the environment. It can inspect its grants with `GET /api/internal/session` or the dashboard bridge’s `gridmind_get_session_context` tool.
