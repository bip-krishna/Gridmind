import fs from "node:fs";
import path from "node:path";
import { createServer } from "node:http";
import { once } from "node:events";
import { execFile, execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { randomBytes } from "node:crypto";

const install = path.resolve(import.meta.dirname, "..");
const hostname = "127.0.0.1";

export function prepareDashboard() {
  const build = path.join(install, ".next/BUILD_ID");
  const isSource = fs.existsSync(path.join(install, "src/app"));
  if (!isSource) {
    if (!fs.existsSync(build)) throw new Error("This install has no dashboard. Install the archive from npm run package.");
    return;
  }
  const builtAt = fs.existsSync(build) ? fs.statSync(build).mtimeMs : 0;
  const stale = ["src", "public", "next.config.mjs", "package-lock.json"].some(relative => {
    const file = path.join(install, relative);
    return fs.statSync(file).mtimeMs > builtAt || (fs.statSync(file).isDirectory() &&
      fs.readdirSync(file, { recursive: true }).some(entry => fs.statSync(path.join(file, entry)).mtimeMs > builtAt));
  });
  if (stale || !fs.existsSync(path.join(install, "dist/mcp/cli.mjs"))) {
    console.log("Building the dashboard for this checkout…");
    const options = { cwd: install, stdio: "inherit" };
    if (process.env.npm_execpath) execFileSync(process.execPath, [process.env.npm_execpath, "run", "build"], options);
    else execFileSync("npm", ["run", "build"], { ...options, shell: process.platform === "win32" });
  }
}

function openBrowser(url) {
  if (process.env.CI || process.env.SSH_CONNECTION ||
    (process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY)) return;
  const [program, ...args] = process.platform === "win32" ? ["rundll32.exe", "url.dll,FileProtocolHandler", url]
    : [process.platform === "darwin" ? "open" : "xdg-open", url];
  execFile(program, args, { timeout: 10000 }, error => {
    if (error) console.error("Open the dashboard link above in your browser.");
  });
}

export async function startDashboard(info, { port, open, desktop = false }) {
  // Bind before preparing Next so the dashboard and all child agents always use
  // the actual port, even when another local dev server already occupies 3000.
  let handler;
  const key = desktop ? randomBytes(32).toString("hex") : null;
  const server = createServer((req, res) => {
    if (!handler) return res.writeHead(503).end("Starting Gridmind…");
    if (key) {
      const agent = /^\/api\/internal\/[a-zA-Z0-9_/-]+(?:\?|$)/.test(req.url) && /^Bearer /i.test(req.headers.authorization ?? "");
      if (req.headers.host !== hostname + ":" + server.address()?.port ||
          (!agent && req.headers["x-gridmind-desktop"] !== key)) return res.writeHead(403).end("Open Gridmind to use this dashboard.");
      delete req.headers["x-gridmind-desktop"];
    }
    return handler(req, res);
  });
  async function listen(value) {
    server.listen(value, hostname);
    await once(server, "listening");
  }
  try {
    await listen(port ?? 3000);
  } catch (error) {
    if (error.code !== "EADDRINUSE") throw error;
    if (port !== undefined) throw new Error(`Port ${port} is busy. Retry without --port to find an available port.`);
    await listen(0);
  }
  try {
    const bound = server.address().port;
    const origin = `http://${hostname}:${bound}`;
    process.chdir(install);
    Object.assign(process.env, {
      NODE_ENV: "production", PORT: String(bound), GRIDMIND_API_URL: origin,
      GRIDMIND_DATA_DIR: info.directory, GRIDMIND_LOCAL_PROJECT: JSON.stringify(info),
    });
    // Seed exactly the manifest's ID before the first client connects. The
    // memory bundle and dashboard read their data directory at import time.
    const memory = await import("../dist/memory/project-mcp.mjs");
    memory.ensureProject({ bindDashboard: true });
    const { default: next } = await import("next");
    const app = next({ dir: install, dev: false, hostname, port: bound, httpServer: server });
    await app.prepare();
    handler = app.getRequestHandler();
    const url = `${origin}/projects/${info.id}`;
    try { createRequire(import.meta.url)("node-pty"); }
    catch { console.warn("The optional browser terminal is unavailable. Memory and the dashboard still work."); }
    const reopen = fs.existsSync(path.join(install, "src/app"))
      ? "From this checkout, run node bin/gridmind.mjs dashboard --project <folder> to reopen."
      : "Reopen with gridmind dashboard in your project.";
    console.log(`\nDashboard ready at ${url}\nPress Ctrl+C to stop. ${reopen}`);
    if (open) openBrowser(url);
    const stop = () => {
      server.close();
      server.closeAllConnections();
      void app.close().finally(() => process.exit(0));
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    if (desktop) {
      process.once("disconnect", stop);
      if (process.connected) process.send({ url, key });
      else stop();
    }
  } catch (error) {
    server.close();
    throw error;
  }
}
