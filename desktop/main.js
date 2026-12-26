'use strict';
// Empires desktop app: one double-clickable program for Windows (built with `npm run dist`).
// It runs the game server inside the app, so single player, the world campaign and hosting
// multiplayer all work with nothing else installed, and opens the game in its own window.

const { app, BrowserWindow, Menu, dialog, shell } = require('electron');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');

// Everything the game keeps (saved Realms, the World Campaign, menu settings, multiplayer
// worlds) lives in an "Empires Data" folder next to Empires.exe, so the game folder holds it
// all and can be moved or backed up as one. The portable .exe unpacks itself into a temporary
// folder to run, so the folder of the .exe that was double-clicked comes from
// PORTABLE_EXECUTABLE_DIR, which the portable launcher sets.
const DATA_FOLDER = 'Empires Data';
// What older versions kept in %APPDATA%\Empires and that is moved over once.
const CARRY_OVER = ['Local Storage', 'IndexedDB', 'worlds'];

function exeFolder() {
  if (process.env.PORTABLE_EXECUTABLE_DIR) return process.env.PORTABLE_EXECUTABLE_DIR;
  if (app.isPackaged) return path.dirname(process.execPath);
  return null; // `npm run desktop` while developing: keep Electron's usual folder
}

// Windows can start a program straight from inside a .zip: it unpacks it into a temporary
// folder first (Temp1_Empires-....zip for Windows itself, 7zO... for 7-Zip, Rar$EX... for
// WinRAR) and wipes that folder later, so saves made "next to the .exe" there would vanish.
function canonical(dir) {
  try { return fs.realpathSync.native(dir); } catch { return path.resolve(dir); }
}

function insideTempFolder(dir) {
  const here = canonical(dir).toLowerCase();
  if (/[\\/](temp\d+_[^\\/]*\.zip|7zo[^\\/]*|rar\$ex[^\\/]*)([\\/]|$)/i.test(here)) return true;
  const temps = [os.tmpdir()];
  try { temps.push(app.getPath('temp')); } catch {}
  return temps.some((t) => {
    const temp = canonical(t).toLowerCase();
    return here === temp || here.startsWith(temp + path.sep);
  });
}

let startedFromZip = false;

function writable(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, '.write-test');
    fs.writeFileSync(probe, 'ok');
    fs.unlinkSync(probe);
    return true;
  } catch { return false; }
}

function hasData(dir) { return CARRY_OVER.some((name) => fs.existsSync(path.join(dir, name))); }

function useDataFolderBesideExe() {
  const base = exeFolder();
  if (!base) return;
  // Started from inside the zip: keep saves in the old place (%APPDATA%\Empires), which
  // stays put, and tell the player to unpack the zip (see warnAboutZip).
  if (insideTempFolder(base)) { startedFromZip = true; return; }
  const dataDir = path.join(base, DATA_FOLDER);
  // A game folder Windows won't let us write to (like Program Files) keeps the old place.
  if (!writable(dataDir)) return;
  const oldDir = app.getPath('userData');
  // First start of this version: bring over saves and settings from %APPDATA%\Empires.
  // The old copy stays where it was, so nothing is lost if this is ever undone.
  if (path.resolve(oldDir) !== path.resolve(dataDir) && !hasData(dataDir) && hasData(oldDir)) {
    for (const name of CARRY_OVER) {
      const from = path.join(oldDir, name);
      if (!fs.existsSync(from)) continue;
      try { fs.cpSync(from, path.join(dataDir, name), { recursive: true, force: false, errorOnExist: false }); } catch (err) {
        console.error(`Could not copy ${name} from ${oldDir}:`, err);
      }
    }
  }
  app.setPath('userData', dataDir);
}

// Must run before the app is ready, before anything opens the storage.
useDataFolderBesideExe();

const FIRST_PORT = 8080; // keep it fixed when free: saved campaigns are tied to the address
let port = FIRST_PORT;
let win = null;

function portFree(p) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once('error', () => resolve(false));
    probe.once('listening', () => probe.close(() => resolve(true)));
    probe.listen(p);
  });
}

async function startServer() {
  for (let p = FIRST_PORT; p < FIRST_PORT + 20; p++) {
    if (await portFree(p)) { port = p; break; }
  }
  process.env.PORT = String(port);
  // Saved multiplayer worlds go in the same data folder as everything else.
  process.env.WORLD_DIR = path.join(app.getPath('userData'), 'worlds');
  const { server } = require('../server/index.js');
  if (!server.listening) await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
}

function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push(`http://${a.address}:${port}`);
  }
  return out;
}

function home() { return `http://localhost:${port}`; }

function buildMenu() {
  const template = [
    {
      label: 'Game',
      submenu: [
        { label: 'Main Menu', accelerator: 'F5', click: () => win.loadURL(home()) },
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'Full Screen', accelerator: 'F11' },
        { type: 'separator' },
        { role: 'quit', label: 'Quit Empires' },
      ],
    },
    {
      label: 'Multiplayer',
      submenu: [
        {
          label: 'Show My Address for Friends',
          click: () => {
            const addrs = lanAddresses();
            dialog.showMessageBox(win, {
              type: 'info',
              title: 'Host a game',
              message: 'Your game is open for friends on this network.',
              detail: (addrs.length ? 'Friends join at:\n' + addrs.join('\n') : 'No network connection found.') +
                '\n\nThey can use the Empires app (Multiplayer > Join a Friend\'s PC) or any web browser. ' +
                'If Windows asked about the firewall, allow Empires on private networks. ' +
                'Then press Create Room or Create World and share the code.',
            });
          },
        },
        { label: 'Join a Friend\'s PC...', click: () => win.loadFile(path.join(__dirname, 'join.html')) },
        { label: 'Back to My Own Game', click: () => win.loadURL(home()) },
      ],
    },
    {
      label: 'Help',
      submenu: [
        { label: 'How to Play', click: () => shell.openExternal('https://github.com/Yvo-Matthe/Empires#how-to-play') },
        { role: 'toggleDevTools', label: 'Developer Tools' },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function warnAboutZip() {
  if (!startedFromZip) return true;
  const { response } = await dialog.showMessageBox({
    type: 'warning',
    title: 'Empires',
    message: 'Empires is running from inside the zip file.',
    detail: 'Unpack it first, so your saves can be kept in the game folder: right-click the zip, '
      + 'choose "Extract All...", then double-click Empires.exe in the folder that comes out.\n\n'
      + 'If you play now, your saves go to your user folder (%APPDATA%\\Empires) instead.',
    buttons: ['Close and unpack first', 'Play anyway'],
    defaultId: 0,
    cancelId: 0,
  });
  return response === 1;
}

function createWindow() {
  win = new BrowserWindow({
    width: 1600,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    backgroundColor: '#1b1712',
    title: 'Empires: Age of Crowns',
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: { contextIsolation: true, nodeIntegration: false },
  });
  win.maximize();
  win.loadURL(home());
  // Links to other sites open in the normal browser, not inside the game window.
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(async () => {
    if (!(await warnAboutZip())) { app.quit(); return; }
    try {
      await startServer();
    } catch (err) {
      dialog.showErrorBox('Empires could not start', String(err && err.message || err));
      app.quit();
      return;
    }
    buildMenu();
    createWindow();
  });
  app.on('window-all-closed', () => app.quit());
}
