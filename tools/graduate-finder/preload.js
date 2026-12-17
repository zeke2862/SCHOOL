const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('api', {
  loadData: () => ipcRenderer.invoke('load-data'),
  print: () => ipcRenderer.invoke('print'),
  savePdf: (name) => ipcRenderer.invoke('save-pdf', name),
});
