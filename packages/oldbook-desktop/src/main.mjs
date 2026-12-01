import { app, BrowserWindow, dialog, ipcMain, safeStorage, session, autoUpdater } from "electron";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { makeDesktopPaths, sanitizeDiagnostics } from "../../oldbook-core/src/desktop-shell-policy.mjs";
import updater from "update-electron-app";
import squirrelStartup from "electron-squirrel-startup";

const applicationRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const smoke = process.argv.includes("--smoke");
let server = null;
let origin = null;
let token = null;
let window = null;
let locations = null;
let updateState = "unconfigured";

async function readSettings() {
  try {
    const encrypted = await fs.readFile(locations.settings);
    if (!safeStorage.isEncryptionAvailable()) throw new Error("System credential protection is unavailable");
    return JSON.parse(safeStorage.decryptString(encrypted));
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
}

async function storeSettings(value) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error("System credential protection is unavailable");
  await fs.mkdir(path.dirname(locations.settings), { recursive: true });
  await fs.writeFile(locations.settings, safeStorage.encryptString(JSON.stringify(value)));
}

function launchApi(projectsRoot, settings) {
  token = crypto.randomBytes(32).toString("hex");
  const entry = path.join(applicationRoot, "packages", "oldbook-server", "src", "index.mjs");
  server = spawn(process.execPath, [entry], {
    cwd: applicationRoot,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", OLDBOOK_PROJECTS_ROOT: projectsRoot,
      OLDBOOK_DESKTOP_TOKEN: token, OLDBOOK_PORT: "0",
      ...(settings.model?.apiKey ? { SILICONFLOW_API_KEY: settings.model.apiKey,
        SILICONFLOW_BASE_URL: settings.model.baseUrl, SILICONFLOW_MODEL: settings.model.model || "deepseek-ai/DeepSeek-V3.2" } : {}) },
    windowsHide: true, stdio: ["ignore", "pipe", "pipe"]
  });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Local service did not start in time")), 30_000);
    let output = "";
    server.stdout.on("data", chunk => {
      output += chunk.toString();
      const match = output.match(/API listening on (http:\/\/127\.0\.0\.1:\d+)/);
      if (match) { clearTimeout(timer); origin = match[1]; resolve(origin); }
      if (output.length > 2000) output = output.slice(-1000);
    });
    server.stderr.on("data", chunk => { process.stderr.write(sanitizeDiagnostics({ error: chunk.toString() }).error); });
    server.once("exit", code => { clearTimeout(timer); if (!origin) reject(new Error(`Local service exited: ${code}`)); });
  });
}

async function apiPost(pathname, body) {
  const response = await fetch(`${origin}${pathname}`, { method: "POST",
    headers: { "Content-Type": "application/json", "X-Oldbook-Session": token, "X-Oldbook-Origin": origin },
    body: JSON.stringify(body) });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || payload.message || `Service error ${response.status}`);
  return payload;
}

function validSender(event) {
  if (!event.senderFrame?.url?.startsWith(`${origin}/`)) throw new Error("Untrusted desktop window");
}

function registerIpc() {
  ipcMain.handle("oldbook:chooseSources", async event => {
    validSender(event);
    const result = await dialog.showOpenDialog(window, { title: "选择 PDF 或书页图片",
      properties: ["openFile", "multiSelections"], filters: [
        { name: "书页 PDF 与图片", extensions: ["pdf", "png", "jpg", "jpeg", "webp", "bmp", "tif", "tiff"] }
      ] });
    return result.canceled ? [] : result.filePaths.map(filename => ({ path: filename,
      kind: path.extname(filename).toLowerCase() === ".pdf" ? "pdf" : "image" }));
  });
  ipcMain.handle("oldbook:chooseBackupFile", async event => {
    validSender(event);
    const result = await dialog.showOpenDialog(window, { title: "恢复诗笺项目", properties: ["openFile"],
      filters: [{ name: "诗笺备份", extensions: ["shijian"] }] });
    return result.canceled ? null : result.filePaths[0];
  });
  ipcMain.handle("oldbook:chooseBackupOutput", async (event, defaultName) => {
    validSender(event);
    const result = await dialog.showSaveDialog(window, { title: "备份诗笺项目",
      defaultPath: path.join(locations.backups, path.basename(defaultName || "project.shijian")),
      filters: [{ name: "诗笺备份", extensions: ["shijian"] }] });
    return result.canceled ? null : result.filePath;
  });
  ipcMain.handle("oldbook:saveModelSettings", async (event, model) => {
    validSender(event);
    if (typeof model?.apiKey !== "string" || !model.apiKey || typeof model.baseUrl !== "string") {
      throw new Error("模型地址与密钥不能为空");
    }
    const result = await apiPost("/api/desktop/model-settings", model);
    const settings = await readSettings();
    await storeSettings({ ...settings, model });
    return result;
  });
  ipcMain.handle("oldbook:getSettings", async event => {
    validSender(event);
    const settings = await readSettings();
    return { projects: locations.projects, backups: locations.backups,
      version: app.getVersion(), modelConfigured: Boolean(settings.model?.apiKey), updateState };
  });
  ipcMain.handle("oldbook:exportDiagnostics", async event => {
    validSender(event);
    const result = await dialog.showSaveDialog(window, { title: "导出诊断信息", defaultPath: "shijian-diagnostics.json",
      filters: [{ name: "JSON", extensions: ["json"] }] });
    if (result.canceled) return null;
    await fs.writeFile(result.filePath, JSON.stringify(sanitizeDiagnostics({
      app_version: app.getVersion(), api_status: server?.exitCode == null ? "running" : "stopped",
      update_state: updateState
    }), null, 2));
    return result.filePath;
  });
}

function configureUpdates() {
  const url = process.env.OLDBOOK_UPDATE_URL;
  if (!app.isPackaged || smoke) return;
  try {
    updateState = "checking";
    autoUpdater.on("update-available", () => { updateState = "available"; });
    autoUpdater.on("update-not-available", () => { updateState = "current"; });
    autoUpdater.on("update-downloaded", () => { updateState = "downloaded"; });
    autoUpdater.on("error", () => { updateState = "error"; });
    if (url) {
      autoUpdater.setFeedURL({ url });
      autoUpdater.checkForUpdates();
      setInterval(() => autoUpdater.checkForUpdates(), 24 * 60 * 60 * 1000).unref();
    } else {
      updater.updateElectronApp({ updateSource: {
        type: updater.UpdateSourceType.ElectronPublicUpdateService,
        repo: "vivi-shiki/shijian-workbench"
      }, updateInterval: "24 hours" });
    }
  } catch { updateState = "error"; }
}

if (squirrelStartup) app.quit();
else app.whenReady().then(async () => {
  const override = process.env.OLDBOOK_DESKTOP_DATA;
  locations = override ? { projects: path.join(override, "projects"), settings: path.join(override, "settings.enc"),
    logs: path.join(override, "logs"), backups: path.join(override, "backups") }
    : makeDesktopPaths({ appData: path.join(app.getPath("appData"), "Shijian"),
      documents: app.getPath("documents"), version: app.getVersion() });
  await fs.mkdir(locations.projects, { recursive: true });
  await fs.mkdir(locations.backups, { recursive: true });
  await launchApi(locations.projects, await readSettings());
  session.defaultSession.webRequest.onBeforeSendHeaders({ urls: [`${origin}/*`] }, (details, callback) => {
    callback({ requestHeaders: { ...details.requestHeaders,
      "X-Oldbook-Session": token, "X-Oldbook-Origin": origin } });
  });
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  registerIpc();
  window = new BrowserWindow({ width: 1450, height: 950, minWidth: 1050, minHeight: 700,
    show: !smoke, title: "诗笺", webPreferences: {
      preload: path.join(applicationRoot, "packages", "oldbook-desktop", "src", "preload.cjs"),
      contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true
    } });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith(`${origin}/`)) event.preventDefault();
  });
  await window.loadURL(`${origin}/`);
  const apiReady = await window.webContents.executeJavaScript("fetch('/api/projects').then(response => response.ok)");
  if (!apiReady) throw new Error("Desktop window could not reach its local API");
  configureUpdates();
  if (smoke && process.env.OLDBOOK_SMOKE_FILE) {
    await fs.writeFile(process.env.OLDBOOK_SMOKE_FILE,
      JSON.stringify({ api_ready: apiReady, window_ready: !window.isDestroyed(), url: `${origin}/` }));
  }
}).catch(error => {
  console.error(sanitizeDiagnostics({ error: error.message }));
  app.quit();
});

app.on("window-all-closed", () => app.quit());
app.on("before-quit", () => { if (server && server.exitCode == null) server.kill(); });
