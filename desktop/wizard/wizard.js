"use strict";

const api = window.gridmind;
const byId = id => document.getElementById(id);
const sections = [...document.querySelectorAll("#screens > section")];
const steps = [...document.querySelectorAll("ol li")];
const screens = byId("screens");
const notice = byId("notice");
const busy = byId("busy");
let project;
let retry;
let current;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function show(id) {
  notice.hidden = true;
  screens.hidden = false;
  current = byId(id);
  const index = sections.indexOf(current);
  sections.forEach((section, i) => {
    section.hidden = section !== current;
    steps[i].classList.toggle("completed", i < index);
    if (i === index) steps[i].setAttribute("aria-current", "step");
    else steps[i].removeAttribute("aria-current");
  });
  window.scrollTo(0, 0);
  current.querySelector("h1").focus();
}

async function run(message, action, onRetry) {
  if (screens.inert) return;
  const before = current;
  const active = document.activeElement;
  screens.inert = true;
  notice.hidden = true;
  busy.textContent = message;
  busy.hidden = false;
  try {
    await action();
  } catch (error) {
    byId("error").textContent = error.message || "Gridmind couldn’t complete setup.";
    retry = onRetry || (() => run(message, action));
    notice.hidden = false;
    byId("retry").focus();
  } finally {
    busy.hidden = true;
    screens.inert = false;
    if (notice.hidden) {
      if (current !== before || !screens.contains(active)) current?.querySelector("h1").focus();
      else active.focus();
    }
  }
}

function home() {
  return run("Checking this device…", async () => {
    const { recent, gitAvailable, version } = await api.home();
    byId("version").textContent = "Gridmind " + version;
    byId("git-warning").hidden = gitAvailable;
    byId("choose").hidden = !gitAvailable;
    byId("recents").hidden = !gitAvailable || !recent.length;
    const list = byId("recent-list");
    list.replaceChildren();
    for (const entry of recent) {
      const row = element("li", undefined, "recent");
      const open = element("button");
      open.title = entry.path;
      open.setAttribute("aria-label", "Open " + entry.name + " in " + entry.path);
      open.append(element("strong", entry.name), element("code", entry.path));
      open.addEventListener("click", () => inspect(entry.path, true));
      const edit = element("button", "Set up apps", "link");
      edit.setAttribute("aria-label", "Set up apps for " + entry.name);
      edit.addEventListener("click", () => inspect(entry.path, false));
      row.append(open, edit);
      list.append(row);
    }
    show("project");
  });
}

async function inspect(path, reopen) {
  let openExisting = false;
  await run("Checking project and apps…", async () => {
    const info = path ? await api.inspect(path) : await api.choose();
    if (!info) return;
    project = info;
    if (reopen && info.initialized) {
      openExisting = true;
      return;
    }
    byId("folder-name").textContent = project.name;
    byId("folder-name").title = project.path;
    const clients = byId("clients");
    clients.replaceChildren();
    for (const client of project.clients) {
      const row = element("label");
      const input = element("input");
      input.type = "checkbox";
      input.value = client.id;
      input.checked = client.configured || client.detected;
      const status = client.configured ? "Configured" : client.detected ? "Detected" : "Not detected";
      row.append(input, element("span", client.label), element("small", status, client.configured || client.detected ? "found" : ""));
      clients.append(row);
    }
    updateSelection();
    show("apps");
  }, () => inspect(path, reopen));
  if (openExisting) openDashboard();
}

const selected = () => Array.from(document.querySelectorAll("#clients input:checked"), input => input.value);

function updateSelection() {
  const count = selected().length;
  byId("toggle").textContent = count ? "Clear selection" : "Select all";
  byId("selection").textContent = count
    ? "Unselected apps keep their existing settings."
    : "Dashboard only. Existing app connections stay in place.";
}

function fileList(items) {
  const list = element("ul", undefined, "files");
  for (const entry of items) {
    const item = element("li");
    item.append(element("code", typeof entry === "string" ? entry : entry.file));
    if (entry.reason) item.append(element("p", entry.reason));
    list.append(item);
  }
  return list;
}

function showFiles({ changed, skipped }, applied) {
  const panel = byId(applied ? "applied-files" : "preview-files");
  panel.replaceChildren();
  if (skipped.length) {
    const warning = element("div", undefined, "warning");
    warning.append(element("strong", "These files need manual review"), fileList(skipped));
    panel.append(warning);
  }
  if (changed.length) {
    const heading = changed.length + (changed.length === 1 ? " file" : " files");
    if (applied) {
      const details = element("details");
      details.append(element("summary", heading + " updated"), fileList(changed));
      panel.append(details);
    } else {
      panel.append(element("h2", heading + " to create or update"), fileList(changed));
    }
  } else {
    panel.append(element("p", applied ? "No configuration files changed." : "No configuration files need updating.", "hint"));
  }
}

function preview() {
  return run("Checking file changes…", async () => {
    const ids = selected();
    const result = await api.preview(ids);
    const names = project.clients.filter(app => ids.includes(app.id)).map(app => app.label);
    byId("plan").textContent = names.length
      ? "Set up " + new Intl.ListFormat("en").format(names) + " for this project."
      : "Use the dashboard without configuring any apps.";
    byId("folder-path").textContent = project.path;
    showFiles(result, false);
    show("review");
  });
}

function apply() {
  return run("Setting up your project…", async () => {
    const ids = selected();
    const result = await api.apply(ids);
    byId("summary").textContent = result.skipped.length
      ? "You can open " + project.name + " now. Review the skipped files below to finish connecting affected apps."
      : project.name + " is ready to open in Gridmind.";
    byId("trust").hidden = !ids.length;
    showFiles(result, true);
    show("ready");
  }, preview);
}

async function openDashboard() {
  await run("Opening dashboard…", () => api.open(), openDashboard);
  // The native window hides while the dashboard is open. Reset the picker so
  // returning to this window never repeats setup or reuses an old preview.
  if (notice.hidden) await home();
}

byId("choose").addEventListener("click", () => inspect());
byId("check-git").addEventListener("click", home);
byId("retry").addEventListener("click", () => retry());
byId("clients").addEventListener("change", updateSelection);
byId("toggle").addEventListener("click", () => {
  const check = !selected().length;
  document.querySelectorAll("#clients input").forEach(input => { input.checked = check; });
  updateSelection();
});
byId("back-project").addEventListener("click", () => show("project"));
byId("preview").addEventListener("click", preview);
byId("back-apps").addEventListener("click", () => show("apps"));
byId("apply").addEventListener("click", apply);
byId("another").addEventListener("click", home);
byId("open").addEventListener("click", openDashboard);
home();
