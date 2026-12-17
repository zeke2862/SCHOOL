// 畢業／結業證書列印工具：Electron 主程序。完全離線，不連任何校務系統。
// 學生資料從 Excel 匯入；設定與「已登記字號」存在程式旁邊的 data 資料夾。
const { app, BrowserWindow, ipcMain, dialog, Menu } = require('electron');
const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');

const dataDir = () => {
  const d = app.isPackaged ? path.join(path.dirname(process.execPath), 'data') : path.join(__dirname, 'data');
  fs.mkdirSync(d, { recursive: true });
  return d;
};
const cfg = () => JSON.parse(fs.readFileSync(path.join(__dirname, 'app.config.json'), 'utf8'));
const readJson = (f, dflt) => { try { return JSON.parse(fs.readFileSync(path.join(dataDir(), f), 'utf8')); } catch { return dflt; } };
const writeJson = (f, v) => fs.writeFileSync(path.join(dataDir(), f), JSON.stringify(v, null, 2));

const cellText = (v) => {
  if (v == null) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') return v.text != null ? String(v.text) : v.result != null ? String(v.result) : v.richText ? v.richText.map((t) => t.text).join('') : '';
  return String(v).trim();
};

ipcMain.handle('config', () => cfg());
ipcMain.handle('settings:load', () => readJson('settings.json', {}));
ipcMain.handle('settings:save', (e, s) => writeJson('settings.json', s));
ipcMain.handle('register:load', () => readJson('register.json', []));
ipcMain.handle('register:save', (e, r) => writeJson('register.json', r));

ipcMain.handle('excel:import', async (e, title) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showOpenDialog(win, { title, filters: [{ name: 'Excel', extensions: ['xlsx'] }], properties: ['openFile'] });
  if (r.canceled || !r.filePaths[0]) return null;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(r.filePaths[0]);
  const ws = wb.worksheets[0];
  const head = [];
  ws.getRow(1).eachCell({ includeEmpty: true }, (c, i) => (head[i] = cellText(c.value).replace(/\s+/g, '')));
  const rows = [];
  ws.eachRow((row, n) => {
    if (n === 1) return;
    const o = {}; let any = false;
    head.forEach((h, i) => { if (h) { o[h] = cellText(row.getCell(i).value); if (o[h]) any = true; } });
    if (any) rows.push(o);
  });
  return { file: r.filePaths[0], rows };
});
ipcMain.handle('image:pick', async (e, title) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showOpenDialog(win, { title, filters: [{ name: '圖片', extensions: ['png', 'jpg', 'jpeg'] }], properties: ['openFile'] });
  if (r.canceled || !r.filePaths[0]) return null;
  const ext = path.extname(r.filePaths[0]).slice(1).toLowerCase().replace('jpg', 'jpeg');
  return `data:image/${ext};base64,${fs.readFileSync(r.filePaths[0]).toString('base64')}`;
});
ipcMain.handle('folder:pick', async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showOpenDialog(win, { title: '選擇照片資料夾（檔名＝學號.jpg）', properties: ['openDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle('photo:get', (e, dir, no) => {
  if (!dir || !no) return null;
  for (const ext of ['jpg', 'jpeg', 'png']) {
    const f = path.join(dir, `${no}.${ext}`);
    if (fs.existsSync(f)) return `data:image/${ext === 'jpg' ? 'jpeg' : ext};base64,${fs.readFileSync(f).toString('base64')}`;
  }
  return null;
});
ipcMain.handle('print', (e) => BrowserWindow.fromWebContents(e.sender).webContents.print({ silent: false, printBackground: true }));
ipcMain.handle('save-pdf', async (e, name) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showSaveDialog(win, { defaultPath: name, filters: [{ name: 'PDF', extensions: ['pdf'] }] });
  if (r.canceled || !r.filePath) return null;
  fs.writeFileSync(r.filePath, await win.webContents.printToPDF({ pageSize: 'A4', printBackground: true, margins: { marginType: 'none' } }));
  return r.filePath;
});
ipcMain.handle('save-text', async (e, name, text) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showSaveDialog(win, { defaultPath: name });
  if (r.canceled || !r.filePath) return null;
  fs.writeFileSync(r.filePath, '\uFEFF' + text); return r.filePath;
});

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  const win = new BrowserWindow({ width: 1280, height: 860, title: cfg().appName, webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false } });
  win.loadFile('index.html');
});
app.on('window-all-closed', () => app.quit());
