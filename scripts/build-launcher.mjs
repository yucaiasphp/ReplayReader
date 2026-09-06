import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const rootDir = path.dirname(fileURLToPath(new URL("../package.json", import.meta.url)));
const source = path.join(rootDir, "scripts", "launcher.cs");
const output = path.join(rootDir, "澄海录像阅读器.exe");
const icon = path.join(rootDir, "app", "icon.ico");
const frameworkDir = path.join(
  process.env.WINDIR || "C:\\Windows",
  "Microsoft.NET",
  "Framework64",
  "v4.0.30319"
);
const csc = path.join(frameworkDir, "csc.exe");

if (!fs.existsSync(csc)) {
  console.error("未找到 csc.exe，无法编译启动器：", csc);
  process.exit(1);
}

if (fs.existsSync(output)) {
  try {
    fs.unlinkSync(output);
  } catch {
    console.warn("旧启动器正在使用，将覆盖写入。");
  }
}

const result = spawnSync(
  csc,
  [
    "/nologo",
    "/target:winexe",
    `/out:${output}`,
    `/win32icon:${icon}`,
    "/reference:System.Windows.Forms.dll",
    "/reference:System.Drawing.dll",
    source,
  ],
  { cwd: rootDir, encoding: "utf8" }
);

if (result.stdout) process.stdout.write(result.stdout);
if (result.stderr) process.stderr.write(result.stderr);
if (result.status !== 0) process.exit(result.status ?? 1);

console.log("已生成", output);
