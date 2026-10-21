const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("oldbookDesktop", Object.freeze({
  chooseSources: () => ipcRenderer.invoke("oldbook:chooseSources"),
  chooseBackupFile: () => ipcRenderer.invoke("oldbook:chooseBackupFile"),
  chooseBackupOutput: defaultName => ipcRenderer.invoke("oldbook:chooseBackupOutput", defaultName),
  saveModelSettings: settings => ipcRenderer.invoke("oldbook:saveModelSettings", settings),
  getSettings: () => ipcRenderer.invoke("oldbook:getSettings"),
  exportDiagnostics: () => ipcRenderer.invoke("oldbook:exportDiagnostics")
}));
