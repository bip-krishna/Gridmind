import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const [sourceDir, outputFile, iconFile, version] = process.argv.slice(2);
if (!sourceDir || !outputFile || !iconFile || !/^\d+\.\d+\.\d+$/.test(version)) {
  throw new Error("Usage: node desktop/pack-windows.mjs <staged-folder> <output.exe> <icon.ico> <version>");
}
const source = fs.realpathSync(sourceDir);
const output = path.resolve(outputFile);
if (output.startsWith(source + path.sep)) throw new Error("Choose an output location outside the staged folder.");
for (const file of ["Gridmind.exe", "resources/runtime/node.exe"]) {
  if (!fs.statSync(path.join(source, file)).isFile()) throw new Error(`Missing ${file}`);
}

// Generate an exact uninstall list. Never recursively remove the application
// directory, which may contain files that weren't part of this installation.
const remove = [];
let size = 0;
function visit(relative) {
  for (const entry of fs.readdirSync(path.join(source, relative), { withFileTypes: true })) {
    if (!entry.isFile() && !entry.isDirectory()) throw new Error(`Unexpected link in Windows package: ${entry.name}`);
    if (/[<>:"/\\|?*\x00-\x1f]|[. ]$/.test(entry.name)) throw new Error(`Invalid Windows file name: ${entry.name}`);
    const child = path.join(relative, entry.name);
    const escaped = child.split(path.sep).join("\\").replaceAll("$", () => "$$");
    if (entry.isDirectory()) visit(child);
    else size += fs.statSync(path.join(source, child)).size;
    remove.push(`${entry.isDirectory() ? "RMDir" : "Delete"} "$INSTDIR\\${escaped}"`);
  }
}
visit("");
fs.mkdirSync(path.dirname(output), { recursive: true });
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "gridmind-nsis-"));
try {
  const fileList = path.join(temp, "owned.nsh");
  fs.writeFileSync(fileList, "\uFEFF" + remove.join("\r\n") + "\r\n");
  const definitions = {
    SOURCE: source, OUTPUT: output, ICON: fs.realpathSync(iconFile), VERSION: version,
    FILE_LIST: fileList, SIZE_KB: Math.ceil(size / 1024),
  };
  const option = process.platform === "win32" ? "/" : "-";
  execFileSync(process.env.MAKENSIS || "makensis", [
    option + "V2", option + "NOCD",
    ...Object.entries(definitions).map(([name, value]) => option + "D" + name + "=" + value),
    path.join(import.meta.dirname, "installer.nsi"),
  ], { stdio: "inherit" });
  console.log(`Created ${output} (${(fs.statSync(output).size / 1e6).toFixed(1)} MB)`);
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
