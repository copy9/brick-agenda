// Brick Agenda para Windows: abre a agenda numa janela própria e busca anúncios sem o bloqueio do navegador.
const { app, BrowserWindow, ipcMain, net, shell, dialog, Menu } = require('electron');
const path = require('path');
const fs = require('fs/promises');

const okUrl = u => { try { const x = new URL(u); return x.protocol === 'https:' || x.protocol === 'http:'; } catch (e) { return false; } };
async function get(url, ua, accept) {
  if (!okUrl(url)) throw new Error('link inválido');
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 12000);
  try { return await net.fetch(url, { headers: { 'User-Agent': ua, 'Accept': accept, 'Accept-Language': 'pt-BR,pt;q=0.9' }, signal: ctl.signal, redirect: 'follow' }); }
  finally { clearTimeout(t); }
}
ipcMain.handle('getText', async (e, url, ua) => {
  const r = await get(url, ua, 'text/html,application/xhtml+xml');
  const buf = Buffer.from(await r.arrayBuffer()).subarray(0, 3e6);
  return { status: r.status, text: buf.toString('utf8'), url: r.url };
});
ipcMain.handle('getImage', async (e, url, ua) => {
  const r = await get(url, ua, 'image/*'); if (!r.ok) return null;
  const type = (r.headers.get('content-type') || '').split(';')[0];
  if (!/^image\//.test(type)) return null;
  const buf = Buffer.from(await r.arrayBuffer()); if (buf.length > 8e6) return null;
  return { type, b64: buf.toString('base64') };
});
ipcMain.handle('saveFile', async (e, name, text) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('documents'), name), filters: [{ name: 'Backup', extensions: ['json'] }] });
  if (r.canceled || !r.filePath) return false;
  await fs.writeFile(r.filePath, text, 'utf8'); return true;
});
ipcMain.handle('openExternal', (e, url) => { if (okUrl(url)) shell.openExternal(url); });

function createWindow() {
  const win = new BrowserWindow({
    width: 1280, height: 860, minWidth: 360, minHeight: 500, backgroundColor: '#ff5a1f', title: 'Brick Agenda',
    icon: path.join(__dirname, '..', 'www', 'icon-512.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false }
  });
  win.loadFile(path.join(__dirname, '..', 'www', 'index.html'));
  win.webContents.setWindowOpenHandler(({ url }) => { if (okUrl(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file:')) { e.preventDefault(); if (okUrl(url)) shell.openExternal(url); } });
}
Menu.setApplicationMenu(Menu.buildFromTemplate([
  { label: 'Editar', submenu: [{ role: 'undo', label: 'Desfazer' }, { role: 'redo', label: 'Refazer' }, { type: 'separator' }, { role: 'cut', label: 'Recortar' }, { role: 'copy', label: 'Copiar' }, { role: 'paste', label: 'Colar' }, { role: 'selectAll', label: 'Selecionar tudo' }] },
  { label: 'Exibir', submenu: [{ role: 'reload', label: 'Recarregar' }, { role: 'zoomIn', label: 'Aumentar' }, { role: 'zoomOut', label: 'Diminuir' }, { role: 'resetZoom', label: 'Tamanho normal' }, { role: 'togglefullscreen', label: 'Tela cheia' }] }
]));
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { const w = BrowserWindow.getAllWindows()[0]; if (w) { if (w.isMinimized()) w.restore(); w.focus(); } });
  app.whenReady().then(createWindow);
  app.on('window-all-closed', () => app.quit());
}
