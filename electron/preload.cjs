const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("replayApi", {
  getConfig: () => ipcRenderer.invoke("config:get"),
  setReplayRoot: (replayRoot) => ipcRenderer.invoke("config:setRoot", replayRoot),
  pickReplayRoot: () => ipcRenderer.invoke("config:pickRoot"),
  setTheme: (theme) => ipcRenderer.invoke("config:setTheme", theme),
  getTree: () => ipcRenderer.invoke("tree:get"),
  getReplay: (filePath) => ipcRenderer.invoke("replay:get", filePath),
  searchLibrary: (query) => ipcRenderer.invoke("library:search", query),
  revealPath: (filePath) => ipcRenderer.invoke("replay:reveal", filePath),
});
