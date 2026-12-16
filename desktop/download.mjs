// Binary inputs are pinned independently from the npm lockfile. Verify every
// archive, including cache hits, before unpacking it into an application.
import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

export const electronVersion = "45.7.0";
export const nodeVersion = "22.23.2";
export const root = path.resolve(import.meta.dirname, "..");
export const cache = path.join(root, ".test-build", "desktop-cache");
export const targets = {
  "darwin-arm64": {
    electron: "6ccded869a1211225ae94258a0988429fe02aedbdafd979e09fb91c9445a01b3",
    node: "61130f394c1630d211dd50aecc4353d379480f36d3ac913cd85dbba1aed585c6",
    distribution: `node-v${nodeVersion}-darwin-arm64.tar.gz`,
  },
  "win32-x64": {
    electron: "911cf1d9f6f0af55971f53a3e316b5c22706eaba6c54095f976446932c3cfd82",
    node: "0d0f5e39f9f3d9587bc19f73eab3c2c9c4903fd02d6dbf9c853dd81b3d95fad4",
    distribution: "win-x64/node.exe",
  },
};

async function verify(file, expected) {
  const hash = createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  if (hash.digest("hex") !== expected) throw new Error(`Checksum mismatch for ${file}`);
}

async function fetchVerified(url, filename, expected) {
  fs.mkdirSync(cache, { recursive: true });
  const file = path.join(cache, filename);
  if (fs.existsSync(file)) {
    await verify(file, expected);
    return file;
  }
  console.log(`Downloading ${filename}`);
  const temp = file + "." + randomUUID();
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(300000) });
    if (!res.ok) throw new Error(`Download failed (${res.status}) for ${filename}`);
    await pipeline(res.body, fs.createWriteStream(temp, { flags: "wx" }));
    await verify(temp, expected);
    fs.renameSync(temp, file);
    return file;
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

export async function download(target) {
  if (!Object.hasOwn(targets, target)) throw new Error("Select darwin-arm64 or win32-x64");
  const input = targets[target];
  const zip = `electron-v${electronVersion}-${target}.zip`;
  await fetchVerified(`https://github.com/electron/electron/releases/download/v${electronVersion}/${zip}`, zip, input.electron);
  const nodeBinary = await fetchVerified(`https://nodejs.org/dist/v${nodeVersion}/${input.distribution}`,
    `node-v${nodeVersion}-${target}${target.startsWith("win32") ? ".exe" : ".tar.gz"}`, input.node);
  const license = await fetchVerified(`https://raw.githubusercontent.com/nodejs/node/v${nodeVersion}/LICENSE`,
    `node-v${nodeVersion}-LICENSE`, "c738ae413cf561f174e34f6961f8ca458aae2369a73640dda6234c629b98bcc4");
  return { nodeBinary, license };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const target of process.argv.slice(2)) await download(target);
}
