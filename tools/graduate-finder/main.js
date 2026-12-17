// 畢業生查詢程式：Electron 主程序。資料放在程式旁邊的 data 資料夾（graduates.json、transcripts.json），
// 程式本身不連網、不連資料庫。
const { app, BrowserWindow, ipcMain, dialog, Menu } = require('electron');
const fs = require('fs');
const path = require('path');

function dataDir() {
  return app.isPackaged ? path.join(path.dirname(process.execPath), 'data') : path.join(__dirname, 'data');
}
function readJson(name) {
  const f = path.join(dataDir(), name);
  if (!fs.existsSync(f)) return null;
  return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
}

ipcMain.handle('load-data', () => ({
  dir: dataDir(),
  graduates: readJson('graduates.json') || [],
  transcripts: readJson('transcripts.json') || {},
  school: readJson('school.json') || {},
}));
ipcMain.handle('print', async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  win.webContents.print({ silent: false, printBackground: true });
});
ipcMain.handle('save-pdf', async (e, suggested) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showSaveDialog(win, { defaultPath: suggested, filters: [{ name: 'PDF', extensions: ['pdf'] }] });
  if (r.canceled || !r.filePath) return null;
  const buf = await win.webContents.printToPDF({ pageSize: 'A4', printBackground: true });
  fs.writeFileSync(r.filePath, buf);
  return r.filePath;
});

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  const win = new BrowserWindow({
    width: 1280, height: 820, title: '華雲學校 歷年畢業生查詢',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false },
  });
  win.loadFile('index.html');
});
app.on('window-all-closed', () => app.quit());
