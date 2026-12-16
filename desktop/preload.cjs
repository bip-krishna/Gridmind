// This bridge is attached only to the packaged local setup page.
// Sandboxed Electron preload scripts use the restricted CommonJS loader.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { contextBridge, ipcRenderer } = require("electron");

async function invoke(action, value) {
  const reply = await ipcRenderer.invoke("gridmind:setup", action, value);
  if (reply.error) throw new Error(reply.error);
  return reply.value;
}

contextBridge.exposeInMainWorld("gridmind", {
  home: () => invoke("home"),
  choose: () => invoke("choose"),
  inspect: recent => invoke("inspect", recent),
  preview: clients => invoke("preview", clients),
  apply: clients => invoke("apply", clients),
  open: () => invoke("open"),
});
