const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('yahxiDesktop', {
  isElectron: true,
  platform: process.platform,
  getScreenSources: () => ipcRenderer.invoke('yahxi:get-screen-sources'),
  selectScreenSource: (opts) => ipcRenderer.invoke('yahxi:select-screen-source', opts),
  getSettings: () => ipcRenderer.invoke('yahxi:get-settings'),
  setSettings: (opts) => ipcRenderer.invoke('yahxi:set-settings', opts),
  notify: (payload) => ipcRenderer.invoke('yahxi:notify', payload),
});
