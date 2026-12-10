const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('yahxiDesktop', {
  isElectron: true,
  platform: process.platform,
});
