const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('brick', {
  getText: (url, ua) => ipcRenderer.invoke('getText', String(url), String(ua)),
  getImage: (url, ua) => ipcRenderer.invoke('getImage', String(url), String(ua)),
  saveFile: (name, text) => ipcRenderer.invoke('saveFile', String(name), String(text)),
  openExternal: url => ipcRenderer.invoke('openExternal', String(url))
});
