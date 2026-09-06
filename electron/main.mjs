import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs/promises";
import { app, BrowserWindow, dialog, ipcMain, screen, shell } from "electron";
import { createReplayService } from "../src/replay-service.mjs";

const rootDir = path.dirname(fileURLToPath(new URL("../package.json", import.meta.url)));
const appDir = path.join(rootDir, "app");
const dataDir = path.join(rootDir, "data");
const defaultReplayRoot = path.join(rootDir, "Replays");

const service = createReplayService({
  rootDir,
  dataDir,
  defaultReplayRoot,
});

let mainWindow = null;
let zoomTimer = null;

const DESIGN_WIDTH = 1600;
const DESIGN_HEIGHT = 1000;
const THEME_BG = {
  dark: "#101318",
  light: "#f3f6fa",
};

function themeBackground(theme) {
  return THEME_BG[theme] || THEME_BG.dark;
}

function computeZoomFactor(width, height) {
  const zoom = Math.min(width / DESIGN_WIDTH, height / DESIGN_HEIGHT);
  return Math.round(Math.min(2.6, Math.max(0.78, zoom)) * 50) / 50;
}

function applyZoomFactor(win) {
  try {
    if (!win || win.isDestroyed()) return;
    const contents = win.webContents;
    if (!contents || contents.isDestroyed()) return;
    const [width, height] = win.getContentSize();
    const next = computeZoomFactor(width, height);
    const current = Number(contents.getZoomFactor() || 1);
    if (Math.abs(current - next) >= 0.02) {
      contents.setZoomFactor(next);
    }
  } catch {
    // Zoom is best-effort; never block the window from showing.
  }
}

function scheduleZoom(win) {
  clearTimeout(zoomTimer);
  zoomTimer = setTimeout(() => applyZoomFactor(win), 40);
}

function createWindow() {
  const { width: screenWidth, height: screenHeight } = screen.getPrimaryDisplay().workAreaSize;
  const width = Math.max(960, Math.round(screenWidth * 0.631));
  const height = Math.max(620, Math.round(screenHeight * 0.662));
  const zoomFactor = computeZoomFactor(width, height);
  mainWindow = new BrowserWindow({
    width,
    height,
    minWidth: 880,
    minHeight: 580,
    title: "澄海录像阅读器",
    icon: path.join(appDir, "icon.png"),
    autoHideMenuBar: true,
    center: true,
    backgroundColor: themeBackground(service.getConfig().theme),
    webPreferences: {
      preload: path.join(rootDir, "electron", "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      zoomFactor,
    },
  });

  mainWindow.loadFile(path.join(appDir, "index.html"));
  if (process.argv.includes("--dev")) {
    mainWindow.webContents.openDevTools({ mode: "detach" });
  }
  applyZoomFactor(mainWindow);
  mainWindow.webContents.on("did-finish-load", () => applyZoomFactor(mainWindow));
  mainWindow.on("resize", () => scheduleZoom(mainWindow));
  mainWindow.on("maximize", () => scheduleZoom(mainWindow));
  mainWindow.on("unmaximize", () => scheduleZoom(mainWindow));
  mainWindow.on("enter-full-screen", () => scheduleZoom(mainWindow));
  mainWindow.on("leave-full-screen", () => scheduleZoom(mainWindow));
  mainWindow.on("moved", () => scheduleZoom(mainWindow));
  mainWindow.on("closed", () => {
    clearTimeout(zoomTimer);
    mainWindow = null;
  });
}

function wrapIpc(handler) {
  return async (_event, ...args) => {
    try {
      return await handler(...args);
    } catch (error) {
      throw new Error(error?.message || "操作失败");
    }
  };
}

app.setName("澄海录像阅读器");
if (process.platform === "win32") {
  app.setAppUserModelId("com.replayreader.chenghai");
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    if (!mainWindow.isVisible()) mainWindow.show();
    mainWindow.focus();
  });

  ipcMain.handle("config:get", wrapIpc(() => service.getConfig()));
  ipcMain.handle("config:setRoot", wrapIpc((replayRoot) => service.setReplayRoot(replayRoot)));
  ipcMain.handle(
    "config:pickRoot",
    wrapIpc(async () => {
      const result = await dialog.showOpenDialog(mainWindow, {
        title: "选择录像目录",
        defaultPath: service.getConfig().replayRoot,
        properties: ["openDirectory"],
      });
      if (result.canceled || !result.filePaths[0]) return { canceled: true };
      const config = await service.setReplayRoot(result.filePaths[0]);
      return { canceled: false, ...config };
    })
  );
  ipcMain.handle("config:setTheme", wrapIpc(async (theme) => {
    const config = await service.setTheme(theme);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setBackgroundColor(themeBackground(config.theme));
    }
    return config;
  }));
  ipcMain.handle(
    "tree:get",
    wrapIpc(async () => {
      const tree = await service.getTree();
      service.startNameIndex?.(tree)?.catch?.(() => {});
      return tree;
    })
  );
  ipcMain.handle("replay:get", wrapIpc((filePath) => service.getReplay(filePath)));
  ipcMain.handle("library:search", wrapIpc((query) => service.searchLibrary(query)));
  ipcMain.handle(
    "replay:reveal",
    wrapIpc(async (filePath) => {
      const target = String(filePath || service.getConfig().replayRoot || "");
      if (!target) throw new Error("没有可打开的路径。");
      const stat = await fs.stat(target).catch(() => null);
      if (!stat) throw new Error("路径不存在。");
      if (stat.isFile()) shell.showItemInFolder(target);
      else {
        const err = await shell.openPath(target);
        if (err) throw new Error(err);
      }
      return { ok: true };
    })
  );

  app.whenReady().then(async () => {
    await service.loadSettings();
    createWindow();
    screen.on("display-metrics-changed", () => {
      if (mainWindow) scheduleZoom(mainWindow);
    });
  });

  app.on("window-all-closed", () => {
    app.quit();
  });
}
