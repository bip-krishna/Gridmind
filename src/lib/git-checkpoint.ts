import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { hasPermission } from "./agent-policy";
import { checkpointScope, checkpointText, saveCheckpoint } from "./checkpoints";
import type { Session } from "./db";

const git = promisify(execFile);
const sensitive = /(?:^|\/)\.|credential|secret|password|api[-_]?key|private[-_]?key|token|id_(?:rsa|ed25519|ecdsa)|\.(?:pem|p12|pfx|key|jks)$/i;

export function commitSubject(message: string) {
  return checkpointText(message.split(/[\r\n]/, 1)[0]).slice(0, 500);
}

async function committedPaths(cwd: string, sha: string) {
  // Ask only for names in the actual commit, including an initial commit. Never
  // read file contents or accidentally pick up subsequent working tree changes.
  try {
    const { stdout } = await git("git", [
      "diff-tree", "--root", "--no-commit-id", "--name-only", "--no-renames", "-r", "-z", sha, "--",
    ], { cwd, encoding: "utf8", timeout: 2500, maxBuffer: 128 * 1024 });
    return stdout.split("\0").filter(file =>
      file.length > 0 && file.length <= 250 && file === file.trim() &&
      /^[\p{L}\p{N} _./()@+\[\]-]+$/u.test(file) && !file.startsWith("/") &&
      !sensitive.test(file) && checkpointText(file) === file
    ).slice(0, 20);
  } catch {
    // A large diff or timeout should not lose the commit checkpoint.
    return [];
  }
}

export async function captureCommit(input: {
  projectId: string; worktreePath: string; commitSha: string; branch: string; message: string;
  session?: Session; taskId?: string;
}) {
  const { session, taskId, commitSha, branch, message } = input;
  const scope = session ? checkpointScope(session) : "project_shared";
  if (!scope || (scope === "task" && taskId !== session?.task_id)) return { captured: false, pending: 0 };
  if (session && session.project_id !== input.projectId) throw new Error("Commit project does not match session.");
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commitSha)) throw new Error("Invalid commit ID");
  const files = !session || hasPermission(session.policy, "git.read")
    ? await committedPaths(input.worktreePath, commitSha) : [];
  const onBranch = branch && branch.length <= 200 && !/\s/.test(branch) && !sensitive.test(branch) ? ` on ${branch}` : "";
  return saveCheckpoint({
    projectId: input.projectId, sessionId: session?.id, taskId, scope, origin: "automatic",
    agent: session ? session.agent_name || session.agent_type : "Dashboard",
  }, {
    status: "milestone", summary: `Git commit ${commitSha.slice(0, 7)}${onBranch}: "${commitSubject(message)}"`,
    commits: [commitSha], files,
  });
}
