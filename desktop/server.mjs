// Runs in the app's separate Node runtime so native SQLite and PTY bindings
// work identically for the dashboard and external stdio clients.
import { startDashboard } from "../cli/dashboard.mjs";
import { projectInfo } from "../cli/project.mjs";
if (!process.send || !process.argv[2]) throw new Error("Launch the dashboard from Gridmind.");
const info = projectInfo(process.argv[2]);
if (!info.id) throw new Error("Project setup is missing.");
await startDashboard(info, { port: 0, open: false, desktop: true });
