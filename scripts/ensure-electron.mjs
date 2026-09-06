import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const rootDir = path.dirname(fileURLToPath(new URL("../package.json", import.meta.url)));
const electronDir = path.join(rootDir, "node_modules", "electron");
const exe = path.join(electronDir, "dist", "electron.exe");
if (fs.existsSync(exe)) process.exit(0);
if (!fs.existsSync(path.join(electronDir, "install.js"))) process.exit(0);

process.env.ELECTRON_MIRROR ||= "https://npmmirror.com/mirrors/electron/";
const result = spawnSync(process.execPath, [path.join(electronDir, "install.js")], {
  stdio: "inherit",
  env: process.env,
});
process.exit(result.status ?? 1);
