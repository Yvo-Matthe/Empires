'use strict';
// Empires desktop app: one double-clickable program for Windows (built with `npm run dist`).
// It runs the game server inside the app, so single player, the world campaign and hosting
// multiplayer all work with nothing else installed, and opens the game in its own window.

const { app, BrowserWindow, Menu, dialog, shell } = require('electron');
const net = require('net');
const os = require('os');
const path = require('path');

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
  // Saved multiplayer worlds live next to the user's other app data, not inside the program.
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
