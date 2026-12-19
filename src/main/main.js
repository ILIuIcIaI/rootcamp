'use strict';
// Rootcamp - main process: window, menu, the Linux virtual machine
// (see vm.js), the learner's terminal in it and the tutor that prepares and
// checks tasks.

const { app, BrowserWindow, ipcMain, dialog, clipboard, shell } = require('electron');
const path = require('path');
const fs = require('fs');

const { Vm } = require('./vm');
const { loadCourse } = require('./content');
const { openStore } = require('./store');
const { buildMenu } = require('./menu');
const { Tutor } = require('./tutor');
const lost = require('./lost');
const { t } = require('./i18n');
const help = require('./help');

const ROOT = path.join(__dirname, '..', '..');
const SYSTEM_NAME = 'Debian GNU/Linux 13';

// Portable: everything (settings, progress, the virtual machine) lives in the
// folder "data" next to the program. Only when that folder cannot be written
// (program installed somewhere read-only) the user's local app data is used.
function chooseDataDir() {
  if (process.env.ROOTCAMP_DATA) return process.env.ROOTCAMP_DATA;
  if (!app.isPackaged) return path.join(ROOT, '_dev', 'data');
  const exeDir = process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(process.execPath);
  const portable = path.join(exeDir, 'data');
  try {
    fs.mkdirSync(portable, { recursive: true });
    const probe = path.join(portable, '.write-test');
    fs.writeFileSync(probe, '');
    fs.rmSync(probe);
    return portable;
  } catch (_) {
    return path.join(process.env.LOCALAPPDATA || app.getPath('userData'), 'Rootcamp');
  }
}
const DATA_DIR = chooseDataDir();
fs.mkdirSync(DATA_DIR, { recursive: true });
app.setPath('userData', path.join(DATA_DIR, 'app'));   // Electron's own caches, too
app.setPath('crashDumps', path.join(DATA_DIR, 'app', 'crashes'));
const QEMU_DIR = process.env.ROOTCAMP_QEMU ||
  (app.isPackaged ? path.join(process.resourcesPath, 'qemu') : path.join(ROOT, 'vendor', 'qemu'));
// the Debian image and packages that come with the program (tools/fetch-debian.js)
const BUNDLE_DIR = app.isPackaged ? path.join(process.resourcesPath, 'debian') : path.join(ROOT, 'vendor', 'debian');

let win = null;
let store = null;
let tutor = null;
let term = null;           // terminal session in the virtual machine
let termSize = { cols: 100, rows: 30 };
let course = { modules: [], errors: [] };
let phase = 'starting';    // starting | setup | ready
let quitting = false;
let session = null;        // {user, home} of the running session
const vm = new Vm({ dataDir: DATA_DIR, qemuDir: QEMU_DIR, bundleDir: BUNDLE_DIR, log: (m) => console.log('[vm]', m) });

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

function lang() { return store.settings.data.lang; }

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function refreshMenu() {
  if (!win) return;
  const s = store.settings.data;
  const dueCount = tutor ? tutor.dueCount() : 0;
  win.setMenu(buildMenu({ lang: s.lang, fontSize: s.fontSize, panelVisible: s.panelVisible, dueCount, onAction }));
}

// ----------------------------------------------------------------- window --
function createWindow() {
  win = new BrowserWindow({
    width: 1320,
    height: 840,
    minWidth: 900,
    minHeight: 560,
    title: 'Rootcamp',
    backgroundColor: '#f0f0f0',
    icon: path.join(ROOT, 'build', 'icon.ico'),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false,
    },
  });
  refreshMenu();
  win.once('ready-to-show', () => win.show());
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  // Closing the window shuts Linux down properly first (a few seconds).
  win.on('close', (e) => {
    if (quitting || !vm.running) return;
    e.preventDefault();
    quitting = true;
    killTerminal();
    send('app:status', { phase: 'stopping' });
    vm.stop().catch((err) => console.error(err)).finally(() => { if (win && !win.isDestroyed()) win.destroy(); });
  });
  win.on('closed', () => { win = null; killTerminal(); });
  if (process.env.ROOTCAMP_DEBUG) {
    win.webContents.on('console-message', (e) => console.log('[renderer]', e.level, e.message, e.sourceId + ':' + e.lineNumber));
    win.webContents.on('preload-error', (_e, p, err) => console.log('[preload-error]', p, err));
  }
}

// ---------------------------------------------------------------- startup --
vm.on('booting', (b) => send('app:status', { phase: 'booting', accel: b.accel, step: b.step }));
vm.on('lost', (reason) => {
  // during the first setup the setup itself reports what went wrong
  if (quitting || phase === 'setup') return;
  killTerminal();
  send('vm:lost', { reason: String(reason || '') });
});
vm.on('reboot', () => {
  // "sudo reboot" in Linux: start it again, like a real computer would
  if (quitting || phase !== 'ready') return;
  killTerminal();
  startSession().catch((err) => send('vm:lost', { reason: String(err && err.message || err) }));
});
vm.on('agent-restarted', () => { /* the terminal ends; Enter starts a new one */ });

async function boot() {
  if (process.env.ROOTCAMP_DEBUG) console.log('[main] boot');
  phase = 'starting';
  send('app:status', { phase: 'checking' });
  const st = vm.check();
  if (!st.qemu) {
    phase = 'setup';
    send('setup:show', { stage: 'noqemu', detail: `QEMU was not found in ${QEMU_DIR}` });
    return;
  }
  if (!st.installed) {
    phase = 'setup';
    send('setup:show', { stage: 'welcome', suggestedUser: suggestUser(), reservedUsers: [...RESERVED_USERS], bundled: st.bundled, downloadMB: st.downloadMB, folder: DATA_DIR });
    return;
  }
  await startSession();
}

async function startSession() {
  phase = 'starting';
  tutor = null;
  if (!vm.running) await vm.start();
  try { await vm.ensure(); } catch (err) { console.error(err); }
  const info = await vm.info();
  if (!info.ok || !info.user) throw new Error('Linux does not answer as expected:\n' + JSON.stringify(info));
  session = { user: info.user, home: info.home };
  tutor = new Tutor({ linux: vm, modules: course.modules, store, send, lang: lang(), onDueChange: () => refreshMenu() });
  tutor.setUser(info.user, info.home);
  phase = 'ready';
  refreshMenu();
  send('app:ready', { user: info.user, home: info.home, system: SYSTEM_NAME, accel: vm.accel, contentErrors: course.errors });
  startTerminal();
  await tutor.start();
  if (process.env.ROOTCAMP_AUTOPILOT) runAutopilot(process.env.ROOTCAMP_AUTOPILOT);
}

function startFailed(err) {
  console.error(err);
  send('setup:error', String(err && err.message || err));
}

// Developer aid for automated UI tests and screenshots: a JSON file with steps
// like {"wait":1000}, {"type":"ls\r"}, {"js":"..."}, {"action":"next"},
// {"shot":"file.png"}, {"quit":true}. Only active when the variable is set.
async function runAutopilot(file) {
  let steps = [];
  try { steps = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (err) { console.error('autopilot:', err.message); return; }
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  for (const st of steps) {
    if (!win) return;
    if (st.wait) await wait(st.wait);
    if (st.type && term) term.write(st.type);
    if (st.action) await onAction(st.action);
    if (st.answer && tutor) await tutor.submitAnswer(st.answer);
    if (st.js) { try { await win.webContents.executeJavaScript(st.js); } catch (err) { console.error('autopilot js:', err.message); } }
    if (st.size) win.setContentSize(st.size[0], st.size[1]);
    if (st.shot) {
      await win.webContents.executeJavaScript('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
      const img = await win.webContents.capturePage();
      fs.mkdirSync(path.dirname(st.shot), { recursive: true });
      fs.writeFileSync(st.shot, img.toPNG());
    }
    if (st.log && tutor) console.log('AUTOPILOT', JSON.stringify(tutor.view()));
    if (st.quit) { app.quit(); return; }
  }
}

// ----------------------------------------------------------------- setup --
// Names the learner's account must not get: the accounts and groups of the
// Debian system (getent passwd/group, ids below 1000 and nobody/nogroup) and
// the practice accounts and groups of the modules (13: alex, sam, kim,
// support; 14: robin, lee, project). Their tasks create and delete these.
const RESERVED_USERS = new Set((
  '_apt _ssh adm audio backup bin cdrom clock crontab daemon dhcpcd dialout dip disk fax floppy ' +
  'games input irc kmem kvm list lp mail man messagebus news nobody nogroup operator plugdev polkitd ' +
  'proxy render root sasl sgx shadow src sshd staff sudo sync sys systemd-journal systemd-network ' +
  'systemd-resolve systemd-timesync tape tcpdump tty users utmp uucp uuidd video voice www-data ' +
  'alex sam kim robin lee support project').split(' '));

// A Linux user name derived from the Windows user name (the learner can change it).
function suggestUser() {
  let name = '';
  try { name = require('os').userInfo().username || ''; } catch (_) { /* ignore */ }
  name = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9_-]/g, '').replace(/^[^a-z_]+/, '').slice(0, 32);
  return name && !RESERVED_USERS.has(name) ? name : 'learner';
}

async function runSetup({ user, password }) {
  const log = (text) => send('setup:log', text);
  try {
    if (!/^[a-z_][a-z0-9_-]{0,31}$/.test(user || '')) throw new Error('invalid user name');
    if (RESERVED_USERS.has(user)) throw new Error(`the user name ${user} is reserved`);
    if (!password) throw new Error('empty password');
    await vm.install({ user, password }, {
      onStage: (s) => send('setup:stage', s),
      onProgress: (p) => send('setup:progress', p),
      onLog: log,
    });
    await startSession();
  } catch (err) {
    send('setup:error', String(err && err.message || err));
  }
}

// -------------------------------------------------------------- terminal --
function startTerminal() {
  killTerminal();
  if (!session || !vm.running) { send('term:exit', { error: 'Linux is not running' }); return; }
  try {
    term = vm.spawnShell({ user: session.user, cols: termSize.cols, rows: termSize.rows });
  } catch (err) {
    send('term:exit', { error: String(err) });
    return;
  }
  const me = term;
  term.onData((d) => { if (term === me) send('term:data', d); });
  term.onExit((e) => {
    if (term === me) {
      term = null;
      send('term:exit', { code: e.exitCode });
    }
  });
}

function killTerminal() {
  if (term) {
    const old = term;
    term = null;
    try { old.kill(); } catch (_) { /* ignore */ }
  }
}

let restarting = false;
async function restartLinux(statusPhase) {
  if (restarting) return;   // menu item and dialog button: only one restart at a time
  restarting = true;
  try {
    killTerminal();
    tutor = null;
    phase = 'starting';
    send('app:status', { phase: statusPhase || 'booting', accel: vm.accel, step: 'firmware' });
    await vm.stop();
    await startSession();
  } finally {
    restarting = false;
  }
}

// ---------------------------------------------------------------- actions --
async function onAction(id) {
  const s = store.settings.data;
  switch (id) {
    case 'exit': if (win) win.close(); else app.quit(); break;
    case 'overview': if (tutor) send('dialog:overview', tutor.overview()); break;
    case 'check': if (tutor) tutor.check({ silent: false }); break;
    case 'hint': if (tutor) tutor.hint(); break;
    case 'solution': if (tutor) tutor.showSolution(); break;
    case 'prev': if (tutor) tutor.prev(); break;
    case 'next': if (tutor) tutor.next(); break;
    case 'reset-task': if (tutor) tutor.resetTask(); break;
    case 'review': if (tutor) tutor.startReview(); break;
    case 'copy': case 'paste': case 'select-all': case 'clear':
    case 'send-ctrl-c': case 'send-ctrl-d': case 'send-ctrl-q':
      send('term:action', id); break;
    case 'restart-shell': if (phase === 'ready') startTerminal(); send('term:action', 'reset'); break;
    case 'restart-linux':
      if (phase === 'setup' || quitting) break;
      restartLinux().catch(startFailed);
      break;
    case 'toggle-panel': s.panelVisible = !s.panelVisible; store.settings.save(); refreshMenu(); send('settings', s); break;
    case 'font-13': case 'font-15': case 'font-17': case 'font-20':
      s.fontSize = Number(id.slice(5)); store.settings.save(); refreshMenu(); send('settings', s); break;
    case 'lang-de': case 'lang-en':
      s.lang = id.slice(5); store.settings.save(); refreshMenu(); send('settings', s);
      if (tutor) tutor.setLang(s.lang);
      break;
    case 'help-how': send('dialog:help', help.page('how', s.lang)); break;
    case 'help-keys': send('dialog:help', help.page('keys', s.lang)); break;
    case 'help-checks': send('dialog:help', help.page('checks', s.lang)); break;
    case 'help-stuck': send('dialog:help', help.page('stuck', s.lang)); break;
    case 'help-keyboard': send('dialog:help', help.page('keyboard', s.lang)); break;
    case 'help-glossary': if (tutor) send('dialog:glossary', tutor.glossary()); break;
    case 'help-reference': if (tutor) send('dialog:reference', tutor.reference()); break;
    case 'about': send('dialog:help', help.page('about', s.lang, { version: app.getVersion() })); break;
    case 'reset-progress': {
      const r = await dialog.showMessageBox(win, {
        type: 'warning', buttons: [t(s.lang, 'yes'), t(s.lang, 'no')], defaultId: 1, cancelId: 1,
        title: 'Rootcamp', message: t(s.lang, 'confirmResetProgress'),
      });
      if (r.response === 0) {
        const p = store.progress.data;
        Object.assign(p, { current: null, completed: {}, setup: {}, hints: {}, solution: {}, answers: {}, history: {} });
        store.progress.saveNow();
        if (tutor) await tutor.start();
        refreshMenu();
      }
      break;
    }
    case 'reset-linux': {
      if (phase === 'setup' || quitting || !vm.check().installed) break;
      const r = await dialog.showMessageBox(win, {
        type: 'warning', buttons: [t(s.lang, 'yes'), t(s.lang, 'no')], defaultId: 1, cancelId: 1,
        title: 'Rootcamp', message: t(s.lang, 'confirmResetLinux'),
      });
      if (r.response === 0) {
        killTerminal();
        tutor = null;
        phase = 'starting';
        send('app:status', { phase: 'resetting' });
        try {
          await vm.resetDisk();
          const p = store.progress.data;
          p.setup = {};
          p.answers = {};
          store.progress.saveNow();
          await startSession();
        } catch (err) { startFailed(err); }
      }
      break;
    }
    default: break;
  }
}

// -------------------------------------------------------------------- IPC --
function registerIpc() {
  ipcMain.on('app:hello', () => {
    send('settings', store.settings.data);
    send('i18n', help.uiStrings());
    if (course.errors.length) console.error('content errors:\n' + course.errors.join('\n'));
    if (phase === 'ready' && session) {
      // the window was reloaded: show the running session again
      send('app:ready', { user: session.user, home: session.home, system: SYSTEM_NAME, accel: vm.accel, contentErrors: course.errors });
      startTerminal();
      if (tutor) tutor.start();
      return;
    }
    boot().catch(startFailed);
  });
  ipcMain.on('action', (_e, id) => onAction(String(id)));
  ipcMain.on('term:input', (_e, data) => { if (term) term.write(String(data)); });
  ipcMain.on('term:resize', (_e, size) => {
    const cols = Math.max(20, Math.min(500, Number(size.cols) || 80));
    const rows = Math.max(5, Math.min(300, Number(size.rows) || 24));
    termSize = { cols, rows };
    if (term) { try { term.resize(cols, rows); } catch (_) { /* ignore */ } }
  });
  ipcMain.on('term:restart', () => { if (phase === 'ready') startTerminal(); });
  ipcMain.on('shell:report', (_e, report) => { if (tutor) tutor.onShellReport(report); });
  ipcMain.on('task:answer', (_e, text) => { if (tutor) tutor.submitAnswer(text); });
  ipcMain.on('task:open', (_e, key) => { if (tutor) tutor.openKey(String(key)); });
  ipcMain.on('setup:start', (_e, data) => runSetup(data || {}));
  ipcMain.on('setup:retry', () => {
    if (vm.running && phase !== 'ready') vm.stop().catch(() => {}).finally(() => boot().catch(startFailed));
    else boot().catch(startFailed);
  });
  ipcMain.on('settings:panelWidth', (_e, w) => {
    store.settings.data.panelWidth = Math.max(280, Math.min(900, Number(w) || 420));
    store.settings.save();
  });
  ipcMain.handle('clipboard:read', () => clipboard.readText());
  // what the terminal is busy with when no prompt came back (see lost.js)
  ipcMain.handle('fg:query', async () => (tutor && phase === 'ready' ? lost.foreground(vm, tutor.shell.pid) : null));
  ipcMain.on('clipboard:write', (_e, text) => clipboard.writeText(String(text)));
}

app.whenReady().then(() => {
  const sysLang = (app.getPreferredSystemLanguages()[0] || app.getLocale() || 'en').slice(0, 2).toLowerCase();
  store = openStore(DATA_DIR, sysLang);
  course = loadCourse(path.join(ROOT, 'content'));
  registerIpc();
  createWindow();
});

app.on('second-instance', () => {
  if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
});

app.on('window-all-closed', () => {
  killTerminal();
  if (store) { store.settings.saveNow(); store.progress.saveNow(); }
  app.quit();
});

// Last resort (e.g. Windows shuts down): do not leave QEMU running.
app.on('will-quit', () => { if (vm.running) vm.kill(); });
