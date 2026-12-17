const { contextBridge, ipcRenderer } = require('electron');
const call = (n) => (...a) => ipcRenderer.invoke(n, ...a);
contextBridge.exposeInMainWorld('api', {
  config: call('config'), loadSettings: call('settings:load'), saveSettings: call('settings:save'),
  loadRegister: call('register:load'), saveRegister: call('register:save'),
  importExcel: call('excel:import'), pickImage: call('image:pick'), pickFolder: call('folder:pick'), getPhoto: call('photo:get'),
  print: call('print'), savePdf: call('save-pdf'), saveText: call('save-text'),
});
