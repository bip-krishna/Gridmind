import { packager } from "@electron/packager";
import { execFileSync } from "node:child_process";
import path from "node:path";
import fs from "node:fs";
import { download, cache, electronVersion, nodeVersion, root } from "./download.mjs";
import { makeIcon } from "./icon.mjs";

const target = process.argv[2];
const mac = target === "darwin-arm64";
if (mac && process.platform !== "darwin") throw new Error("Create the macOS disk image on a Mac.");
const { nodeBinary, license } = await download(target);
const [platform, arch] = target.split("-");
const { version } = JSON.parse(fs.readFileSync(path.join(root, "package.json")));
const releases = path.join(root, "releases");
const archive = path.join(releases, `gridmind-${version}.tgz`);
if (!fs.existsSync(archive)) throw new Error("Run npm run package first.");
const temp = process.env.GRIDMIND_STAGE_DIR
  ? path.resolve(process.env.GRIDMIND_STAGE_DIR)
  : path.join(root, ".test-build", "desktop");
fs.mkdirSync(temp, { recursive: true });
const source = fs.mkdtempSync(path.join(temp, "shell-"));
const icon = await makeIcon(temp, mac);
const run = (exe, args) => execFileSync(exe, args, { stdio: "inherit" });

// Use the installed, lockfile-pinned runtime dependencies only. Never copy the
// project checkout, npm cache, environment files or local databases.
function copyDependencies(dest) {
  const included = new Set();
  function include(name, parent) {
    let base = parent;
    let folder;
    while (true) {
      folder = path.join(base, "node_modules", name);
      if (fs.existsSync(path.join(folder, "package.json"))) break;
      if (base === root) throw new Error(`Run npm ci with optional dependencies to install ${name}.`);
      base = path.dirname(base);
    }
    if (included.has(folder)) return;
    included.add(folder);
    const pkg = JSON.parse(fs.readFileSync(path.join(folder, "package.json")));
    const output = path.join(dest, path.relative(root, folder));
    fs.cpSync(folder, output, { recursive: true, filter(file) {
      const relative = path.relative(folder, file).split(path.sep).join("/");
      if (/^(node_modules|build|test|tests|\.git)(\/|$)/.test(relative) || /\.(?:map|d\.ts)$/.test(relative)) return false;
      if (name === "next" && relative.startsWith("dist/esm/")) return false;
      if (name === "better-sqlite3" && relative.startsWith("prebuilds/")) return relative === `prebuilds/${target}.node`;
      if (name === "node-pty" && relative.startsWith("prebuilds/")) return relative.split("/")[1] === target && !relative.endsWith(".pdb");
      if (["better-sqlite3", "node-pty"].includes(name) && /^(deps|src|vendor|scripts)(\/|$)/.test(relative)) return false;
      return true;
    }});
    for (const dep of Object.keys(pkg.dependencies || {})) include(dep, folder);
  }
  const pkg = JSON.parse(fs.readFileSync(path.join(dest, "package.json")));
  for (const name of Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies })) include(name, root);
  const prebuild = path.join(dest, "node_modules/node-pty/prebuilds", target);
  fs.accessSync(path.join(prebuild, mac ? "pty.node" : "conpty.node"));
  if (mac) fs.chmodSync(path.join(prebuild, "spawn-helper"), 0o755);
  fs.accessSync(path.join(dest, "node_modules/better-sqlite3/prebuilds", target + ".node"));
}

let output;
try {
  fs.writeFileSync(path.join(source, "package.json"), JSON.stringify({
    name: "gridmind", productName: "Gridmind", main: "main.mjs", version, private: true,
  }));
  for (const file of ["main.mjs", "preload.cjs", "wizard"]) {
    fs.cpSync(path.join(import.meta.dirname, file), path.join(source, file), { recursive: true });
  }
  [output] = await packager({
    dir: source, out: temp, platform, arch, name: "Gridmind", appVersion: version,
    appBundleId: "me.krizn.gridmind", appCategoryType: "public.app-category.developer-tools",
    electronVersion, electronZipDir: cache, icon, asar: true, osxSign: false,
    win32metadata: { CompanyName: "Gridmind contributors" },
    overwrite: true, prune: false, tmpdir: false,
  });
} finally { fs.rmSync(source, { recursive: true, force: true }); }

const app = path.join(output, "Gridmind.app");
const resources = mac ? path.join(app, "Contents/Resources") : path.join(output, "resources");
const runtime = path.join(resources, "runtime");
const dest = path.join(resources, "gridmind");
fs.mkdirSync(runtime, { recursive: true });
fs.mkdirSync(dest, { recursive: true });
run("tar", ["-xzf", archive, "-C", dest, "--strip-components=1"]);
fs.mkdirSync(path.join(dest, "desktop"));
for (const file of ["projects.mjs", "server.mjs"]) {
  fs.copyFileSync(path.join(import.meta.dirname, file), path.join(dest, "desktop", file));
}
copyDependencies(dest);
fs.copyFileSync(license, path.join(runtime, "LICENSE"));
if (mac) {
  const notices = path.join(resources, "electron-licenses");
  fs.mkdirSync(notices, { recursive: true });
  for (const name of ["LICENSE", "LICENSES.chromium.html", "version"]) {
    if (fs.existsSync(path.join(output, name))) fs.renameSync(path.join(output, name), path.join(notices, name));
  }
  run("tar", ["-xzf", nodeBinary, "-C", runtime, "--strip-components=2", `node-v${nodeVersion}-darwin-arm64/bin/node`]);
  fs.chmodSync(path.join(runtime, "node"), 0o755);
  // Local preview only. No developer account credentials are read or used.
  run("codesign", ["--force", "--deep", "--sign", "-", app]);
  run("codesign", ["--verify", "--deep", "--strict", app]);
} else fs.copyFileSync(nodeBinary, path.join(runtime, "node.exe"));
console.log("Prepared", output);
if (!process.argv.includes("--dir")) {
  if (mac) {
    const dmg = path.join(releases, `Gridmind-${version}-arm64.dmg`);
    fs.symlinkSync("/Applications", path.join(output, "Applications"));
    run("hdiutil", ["create", "-ov", "-volname", "Gridmind", "-fs", "HFS+", "-format", "UDZO", "-srcfolder", output, dmg]);
    run("hdiutil", ["verify", dmg]);
  } else {
    run(process.execPath, [path.join(import.meta.dirname, "pack-windows.mjs"), output,
      path.join(releases, `Gridmind-Setup-${version}-x64.exe`), icon, version]);
  }
}
