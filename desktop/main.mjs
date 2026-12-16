import { app, BrowserWindow, dialog, ipcMain, Menu, session, shell } from "electron";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { randomUUID } from "node:crypto";

const runtime = path.join(process.resourcesPath, "runtime");
const node = path.join(runtime, process.platform === "win32" ? "node.exe" : "node");
const root = path.join(process.resourcesPath, "gridmind");
const wizardURL = pathToFileURL(path.join(import.meta.dirname, "wizard/index.html")).href;
const run = promisify(execFile);
let wizard, dashboard, backend;
let selected = null;
let preview = null;
let busy = false;
let quitting = false;

// Finder and Explorer often supply a different PATH from an interactive shell.
// Never source shell profiles or pass inherited project overrides to setup.
function environment() {
  const env = { ...process.env };
  const home = os.homedir();
  const paths = [runtime, ...(process.env.PATH || "").split(path.delimiter)];
  if (process.platform === "darwin") {
    paths.push("/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin",
      ...[".local/bin", ".opencode/bin", ".volta/bin", ".bun/bin", ".npm-global/bin"].map(dir => path.join(home, dir)));
    const nvm = path.join(home, ".nvm/versions/node");
    try {
      const versions = fs.readdirSync(nvm).filter(v => /^v\d+\.\d+\.\d+$/.test(v));
      for (const v of versions.sort((a, b) => b.localeCompare(a, "en", { numeric: true }))) paths.push(path.join(nvm, v, "bin"));
    } catch { /* No NVM installation. */ }
  } else if (env.APPDATA) paths.push(path.join(env.APPDATA, "npm"));
  for (const key of Object.keys(env)) {
    if (/^(PATH$|GIT_|GRIDMIND_|NODE_OPTIONS$|NODE_PATH$|ELECTRON_)/i.test(key)) delete env[key];
  }
  env.PATH = [...new Set(paths.filter(dir => path.isAbsolute(dir)))].join(path.delimiter);
  env.NEXT_TELEMETRY_DISABLED = "1";
  return env;
}

async function project(...args) {
  try {
    const { stdout } = await run(node, [path.join(root, "desktop/projects.mjs"), ...args], {
      cwd: root, env: environment(), timeout: 30000, windowsHide: true, maxBuffer: 1024 * 1024,
    });
    return JSON.parse(stdout);
  } catch (error) {
    throw new Error(error.stderr?.trim().slice(0, 500) || "Gridmind could not check the project. Verify the installation and folder permissions.");
  }
}

function recentFile() { return path.join(app.getPath("userData"), "projects.json"); }
function recents() {
  try {
    const paths = JSON.parse(fs.readFileSync(recentFile(), "utf8"));
    return paths.filter(p => typeof p === "string" && path.isAbsolute(p)).slice(0, 8);
  } catch { return []; }
}
function remember(folder) {
  const data = [folder, ...recents().filter(p => p !== folder)].slice(0, 8);
  const temp = recentFile() + ".tmp";
  try {
    fs.writeFileSync(temp, JSON.stringify(data), { mode: 0o600 });
    fs.renameSync(temp, recentFile());
  } catch { /* Opening a valid project should not depend on saving recents. */ }
}

function guardWindow(win, origin) {
  win.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const dest = new URL(url);
      if (origin && dest.protocol === "https:" && ["github.com", "platform.openai.com"].includes(dest.hostname)) {
        void shell.openExternal(dest.href);
      }
    } catch { /* Ignore malformed links. */ }
    return { action: "deny" };
  });
  function block(event, url) {
    if (!origin || !url.startsWith(origin + "/")) event.preventDefault();
  }
  win.webContents.on("will-navigate", block);
  win.webContents.on("will-redirect", block);
  win.webContents.on("will-attach-webview", event => event.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
}

function stopBackend() {
  const child = backend;
  backend = null;
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  if (child.connected) child.disconnect();
  const timer = setTimeout(() => {
    if (child.exitCode === null && !child.signalCode) child.kill();
  }, 4000);
  timer.unref();
  child.once("exit", () => clearTimeout(timer));
}

function startServer(folder) {
  return new Promise((resolve, reject) => {
    const child = spawn(node, [path.join(root, "desktop/server.mjs"), folder], {
      cwd: root, env: environment(), stdio: ["ignore", "ignore", "pipe", "ipc"], windowsHide: true,
    });
    backend = child;
    let errors = "";
    child.stderr.on("data", data => { errors = (errors + data).slice(-1500); });
    const timer = setTimeout(() => reject(new Error("The dashboard took too long to start. Reopen this project to retry.")), 45000);
    child.once("message", ready => {
      clearTimeout(timer);
      if (!ready || !/^http:\/\/127\.0\.0\.1:\d+\/projects\/[\w-]+$/.test(ready.url) ||
          !/^[0-9a-f]{64}$/.test(ready.key)) return reject(new Error("Invalid dashboard startup response."));
      resolve(ready);
    });
    child.once("error", error => { clearTimeout(timer); reject(error); });
    child.once("exit", () => {
      clearTimeout(timer);
      reject(new Error(errors.trim().slice(0, 420) || "The dashboard stopped during startup."));
      if (backend === child && dashboard && !quitting) {
        dashboard.destroy();
        dialog.showErrorBox("Dashboard stopped", "Reopen the project to continue. Your saved memory stays in its project folder.");
      }
    });
  });
}

async function openDashboard(folder) {
  if (dashboard) return dashboard.focus();
  const { url, key } = await startServer(folder);
  const origin = new URL(url).origin;
  const partition = session.fromPartition("gridmind-" + randomUUID());
  // Keep the desktop session key in the main process, never in a URL or the
  // page. Clients using the internal agent API still authenticate separately.
  partition.webRequest.onBeforeSendHeaders((details, callback) => {
    if (details.url.startsWith(origin + "/")) details.requestHeaders["X-Gridmind-Desktop"] = key;
    callback({ requestHeaders: details.requestHeaders });
  });
  const win = new BrowserWindow({
    width: 1340, height: 890, minWidth: 780, minHeight: 600, show: false,
    title: "Gridmind", backgroundColor: "#f5faff",
    webPreferences: { session: partition, nodeIntegration: false, contextIsolation: true, sandbox: true },
  });
  guardWindow(win, origin);
  win.on("closed", () => {
    if (win === dashboard) dashboard = null;
    stopBackend();
    if (!quitting && !wizard.isDestroyed()) wizard.show();
  });
  try {
    await win.loadURL(url);
    if (backend?.exitCode !== null) throw new Error("Dashboard process exited.");
    dashboard = win;
    remember(folder);
    wizard.hide();
    win.show();
  } catch (error) {
    win.destroy();
    throw error;
  }
}

async function setup(action, value) {
  if (action === "home") {
    selected = preview = null;
    return {
      recent: recents().map(p => ({ path: p, name: path.basename(p) })),
      gitAvailable: await project("git"), version: app.getVersion(),
    };
  }
  if (dashboard) throw new Error("Close the current dashboard before changing projects.");
  if (action === "choose" || action === "inspect") {
    preview = selected = null;
    let folder;
    if (action === "choose") {
      const result = await dialog.showOpenDialog(wizard, { title: "Choose a Git project", properties: ["openDirectory"] });
      if (result.canceled || !result.filePaths[0]) return null;
      folder = result.filePaths[0];
    } else {
      if (!recents().includes(value)) throw new Error("Select the project folder again.");
      folder = value;
    }
    selected = await project("inspect", folder);
    return selected;
  }
  if (!selected) throw new Error("Select a project first.");
  const current = await project("inspect", selected.path);
  if (current.path !== selected.path) throw new Error("The project moved. Choose its folder again.");
  if (action === "open") {
    if (!current.initialized) throw new Error("Set up the project before opening it.");
    try { await openDashboard(current.path); }
    catch (error) { stopBackend(); throw error; }
    return true;
  }
  if (!Array.isArray(value) || value.length > current.clients.length ||
      value.some(id => !current.clients.some(c => c.id === id))) throw new Error("Choose supported apps.");
  const selection = JSON.stringify(value);
  if (action === "preview") {
    const plan = await project("preview", selected.path, selection);
    preview = { selection, plan: JSON.stringify(plan) };
    return plan;
  }
  if (action === "apply" && selection === preview?.selection) {
    const previous = preview;
    preview = null;
    const plan = await project("preview", selected.path, selection);
    if (previous.plan !== JSON.stringify(plan)) throw new Error("Files changed. Review the updated file list before applying.");
    return project("apply", selected.path, selection);
  }
  throw new Error("Review the files before applying changes.");
}

function showCurrent() {
  const win = dashboard || wizard;
  if (win?.isMinimized()) win.restore();
  win?.show();
  win?.focus();
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", showCurrent);
  app.on("activate", showCurrent);
  app.on("before-quit", () => { quitting = true; stopBackend(); });
  app.on("window-all-closed", () => app.quit());
  app.whenReady().then(async () => {
    if (process.platform === "darwin" && /^\/Volumes\/|\/AppTranslocation\//.test(process.execPath)) {
      dialog.showErrorBox("Move Gridmind to Applications", "Drag Gridmind into Applications, then launch it there so your coding apps can keep finding the bundled runtime.");
      return app.quit();
    }
    ipcMain.handle("gridmind:setup", async (event, action, value) => {
      if (event.sender !== wizard.webContents || event.senderFrame !== wizard.webContents.mainFrame ||
          event.senderFrame.url !== wizardURL || busy) return { error: "Setup is unavailable." };
      busy = true;
      try { return { value: await setup(action, value) }; }
      catch (error) { return { error: error.message || "Could not finish setup." }; }
      finally { busy = false; }
    });
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      ...(process.platform === "darwin" ? [{ role: "appMenu" }] : []),
      { label: "Project", submenu: [
        { label: "Switch Project…", accelerator: "CmdOrCtrl+O", click: () => dashboard ? dashboard.close() : showCurrent() },
        { role: "close" }, ...(process.platform === "darwin" ? [] : [{ role: "quit" }]),
      ] },
      { role: "editMenu" }, { role: "viewMenu" }, { role: "windowMenu" },
    ]));
    wizard = new BrowserWindow({
      width: 980, height: 700, minWidth: 760, minHeight: 620, show: false,
      title: "Gridmind", backgroundColor: "#f5faff",
      webPreferences: { preload: path.join(import.meta.dirname, "preload.cjs"), nodeIntegration: false, contextIsolation: true, sandbox: true },
    });
    guardWindow(wizard);
    wizard.on("closed", () => app.quit());
    await wizard.loadURL(wizardURL);
    wizard.show();
  }).catch(error => { dialog.showErrorBox("Could not start Gridmind", error.message); app.quit(); });
}
