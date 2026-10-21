import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import test from "node:test";

test("packaged Windows application starts without a development server", { timeout: 45_000 }, async t => {
  const executable = path.resolve("out/诗笺-win32-x64/Shijian.exe");
  if (!(await fs.stat(executable).catch(() => null))) return t.skip("Run desktop:package first");
  const appDirectory = path.join(path.dirname(executable), "resources", "app");
  for (const forbidden of [".env.local", "data", ".codex-tmp", ".playwright-cli"]) {
    assert.equal(await fs.stat(path.join(appDirectory, forbidden)).catch(() => null), null,
      `Packaged application must exclude ${forbidden}`);
  }
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "shijian-packaged-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const marker = path.join(directory, "ready.json");
  const child = spawn(executable, ["--smoke"], { cwd: path.dirname(executable),
    env: { ...process.env, OLDBOOK_SMOKE_FILE: marker, OLDBOOK_DESKTOP_DATA: directory },
    stdio: "ignore", windowsHide: true });
  t.after(() => { if (child.exitCode == null) child.kill(); });
  let ready = null;
  for (let attempt = 0; attempt < 120; attempt++) {
    try { ready = JSON.parse(await fs.readFile(marker, "utf8")); break; }
    catch { if (child.exitCode != null) break; }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  assert.ok(ready, `Packaged application exited ${child.exitCode ?? "without a readiness marker"}`);
  assert.equal(ready.api_ready, true);
  assert.equal(ready.window_ready, true);
  assert.match(ready.url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
});
