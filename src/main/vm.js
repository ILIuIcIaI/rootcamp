'use strict';
// Rootcamp - the Linux system: a Debian GNU/Linux 13 virtual machine,
// run by the portable QEMU in vendor/qemu. Everything lives in one folder
// (normally "data\vm" next to the program); nothing is installed on Windows
// and the virtual machine cannot see Windows' files.
//
//   base.qcow2    the official Debian cloud image (read only): a copy of the
//                 one that comes with the program (resources\debian, made by
//                 tools/fetch-debian.js), or downloaded when there is none
//   system.qcow2  what the setup changed (your account, programs); read only
//                 after the setup
//   disk.qcow2    everything you changed since; "Reset Linux" replaces it
//   vm.json       facts about the setup (user name, the agent's secret)
//   serial.log    the console output of the last start (for troubleshooting)
//
// Inside, agent.py (a systemd service) runs the tutor's scripts as root and
// opens your terminal. It talks to this file over two virtio-serial ports,
// which QEMU connects to TCP sockets on 127.0.0.1 (taken by this program as
// soon as QEMU starts, so nothing else can use them).

const { spawn, execFile, execFileSync } = require('child_process');
const { EventEmitter } = require('events');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const https = require('https');
const net = require('net');
const path = require('path');
const { StringDecoder } = require('string_decoder');

const IMAGE_DIR_URL = 'https://cloud.debian.org/images/cloud/trixie/latest/';
const IMAGE_NAME = 'debian-13-genericcloud-amd64.qcow2';
const IMAGE_MB = 344;
const SETUP_VERSION = 1;
const DISK_SIZE = '16G';
const LINUX_DIR = path.join(__dirname, '..', 'linux');
const LIB = '/usr/local/lib/rootcamp';
const HELPERS = [
  ['shell-integration.bash', '644'], ['checklib.bash', '644'], ['provision.sh', '755'],
  ['packages.list', '644'], ['ensure.sh', '755'], ['fg-query.sh', '755'], ['agent.py', '755'],
];
// where the setup puts the .deb files that came with the program (removed
// again by provision.sh once they are installed)
const PACKAGES_DIR = '/var/cache/rootcamp/packages';
const REPO_DIR = '/var/cache/rootcamp/repo';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function readLinuxFile(name) {
  return fs.readFileSync(path.join(LINUX_DIR, name), 'utf8').replace(/\r\n/g, '\n');
}

// QEMU options are comma separated: a comma inside a value is written twice.
function qopt(value) { return String(value).replace(/,/g, ',,'); }

// Makes folder dst a copy of folder src: copies what is missing or differs.
function syncDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, e.name);
    const to = path.join(dst, e.name);
    if (e.isDirectory()) { syncDir(from, to); continue; }
    const data = fs.readFileSync(from);
    let same = false;
    try { same = fs.readFileSync(to).equals(data); } catch (_) { /* not there yet */ }
    if (!same) fs.writeFileSync(to, data);
  }
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function processAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (err) { return err.code === 'EPERM'; }
}

// Image name of a running process (Windows), '' when it does not exist.
function processImage(pid) {
  try {
    const out = execFileSync('tasklist.exe', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true, timeout: 10000 });
    const m = out.match(/^"([^"]+)"/m);
    return m ? m[1].toLowerCase() : '';
  } catch (_) { return ''; }
}

// ------------------------------------------------------------- downloads --
function request(url, headers = {}, redirects = 5) {
  return new Promise((resolve, reject) => {
    const lib = url.startsWith('https:') ? https : http;
    const req = lib.get(url, { headers: { 'User-Agent': 'Rootcamp', ...headers } }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects > 0) {
        res.resume();
        resolve(request(new URL(res.headers.location, url).toString(), headers, redirects - 1));
        return;
      }
      resolve(res);
    });
    req.setTimeout(60000, () => req.destroy(new Error(`no answer from ${new URL(url).host} for 60 seconds`)));
    req.on('error', reject);
  });
}

async function fetchText(url) {
  const res = await request(url);
  if (res.statusCode !== 200) { res.resume(); throw new Error(`${url}: HTTP ${res.statusCode}`); }
  const chunks = [];
  for await (const c of res) chunks.push(c);
  return Buffer.concat(chunks).toString('utf8');
}

// Download url to file; continues a partial download if the file exists.
async function download(url, file, onProgress) {
  let have = 0;
  try { have = fs.statSync(file).size; } catch (_) { /* new download */ }
  const res = await request(url, have ? { Range: `bytes=${have}-` } : {});
  if (res.statusCode === 416) { res.resume(); return; } // already complete
  if (res.statusCode === 200) have = 0;
  else if (res.statusCode !== 206) { res.resume(); throw new Error(`${url}: HTTP ${res.statusCode}`); }
  const total = have + Number(res.headers['content-length'] || 0);
  const out = fs.createWriteStream(file, { flags: have ? 'a' : 'w' });
  let got = have;
  let last = 0;
  await new Promise((resolve, reject) => {
    res.on('data', (c) => {
      got += c.length;
      const now = Date.now();
      if (onProgress && now - last > 250) { last = now; onProgress({ received: got, total }); }
    });
    res.on('error', reject);
    res.setTimeout(60000, () => res.destroy(new Error('the download stalled for 60 seconds')));
    out.on('error', reject);
    out.on('finish', resolve);
    res.pipe(out);
  });
  if (onProgress) onProgress({ received: got, total });
  if (total && got < total) throw new Error('the download was interrupted');
}

// The Debian image and packages that come with the program (bundle.json in
// dir, written by tools/fetch-debian.js); null when there are none or they
// are incomplete: then the setup downloads the image instead.
function readBundle(dir, log = () => {}) {
  if (!dir || !fs.existsSync(path.join(dir, 'bundle.json'))) return null;
  try {
    const b = JSON.parse(fs.readFileSync(path.join(dir, 'bundle.json'), 'utf8'));
    const img = b && b.image;
    if (!img || !/^[A-Za-z0-9._-]+\.qcow2$/.test(img.file) || !/^[0-9a-f]{128}$/.test(img.sha512)) throw new Error('no image in bundle.json');
    if (!Array.isArray(b.packages)) throw new Error('no package list in bundle.json');
    const repo = Array.isArray(b.repo) ? b.repo : [];
    for (const [sub, list] of [['packages', b.packages], ['repo', repo]]) {
      for (const p of list) {
        if (!/^[a-z0-9][a-z0-9.+-]*_[A-Za-z0-9.+~-]+_[a-z0-9]+\.deb$/.test(p.file) || !/^[0-9a-f]{64}$/.test(p.sha256)) throw new Error('bad package entry in bundle.json');
        if (!fs.existsSync(path.join(dir, sub, p.file))) throw new Error(`missing: ${sub}/${p.file}`);
      }
    }
    if (fs.statSync(path.join(dir, img.file)).size !== img.size) throw new Error('the image has the wrong size');
    return { dir, build: String(b.build || ''), image: img, packages: b.packages, repo };
  } catch (err) {
    log(`the Debian bundle in ${dir} cannot be used (${err.message}); the setup will download the image`);
    return null;
  }
}

// Copies src to dst and returns the SHA-512 of what was copied (one pass).
function copyAndHash(src, dst, onProgress) {
  return new Promise((resolve, reject) => {
    const total = fs.statSync(src).size;
    const h = crypto.createHash('sha512');
    let done = 0;
    let last = 0;
    const rs = fs.createReadStream(src, { highWaterMark: 4 * 1024 * 1024 });
    const ws = fs.createWriteStream(dst);
    rs.on('data', (c) => {
      h.update(c);
      done += c.length;
      const now = Date.now();
      if (onProgress && now - last > 250) { last = now; onProgress({ received: done, total }); }
    });
    rs.on('error', reject);
    ws.on('error', reject);
    ws.on('finish', () => {
      if (onProgress) onProgress({ received: done, total });
      resolve(h.digest('hex'));
    });
    rs.pipe(ws);
  });
}

function sha512(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha512');
    fs.createReadStream(file).on('data', (c) => h.update(c)).on('error', reject).on('end', () => resolve(h.digest('hex')));
  });
}

// ------------------------------------------------------------ the agent --
// The link to agent.py: JSON messages on the ctl port, raw terminal bytes on
// the tty port.
class AgentLink extends EventEmitter {
  constructor({ ctlPort, ttyPort, token, log }) {
    super();
    this.ctlPort = ctlPort;
    this.ttyPort = ttyPort;
    this.token = token;
    this.log = log;
    this.ctl = null;
    this.tty = null;
    this.up = false;
    this.version = 0;
    this.closed = false;
    this.nextId = 1;
    this.pending = new Map();
    this.buf = '';
    this.ttyDecoder = new StringDecoder('utf8');
  }

  connect() {
    this.ctl = this.dial(this.ctlPort, (sock) => {
      sock.setEncoding('utf8');
      sock.on('data', (d) => this.onCtl(d));
      this.send({ t: 'hello', token: this.token });
    }, () => this.down('the connection to Linux was closed'));
    const dialTty = () => {
      this.tty = this.dial(this.ttyPort, (sock) => {
        sock.on('data', (d) => this.emit('tty-data', this.ttyDecoder.write(d)));
      }, () => { if (!this.closed) setTimeout(dialTty, 200); });   // connect again
    };
    dialTty();
  }

  // QEMU opens its sockets a moment after it starts: keep trying.
  dial(port, onConnect, onClose) {
    const holder = { sock: null };
    const attempt = (tries) => {
      if (this.closed) return;
      const sock = net.connect({ host: '127.0.0.1', port });
      let connected = false;
      sock.on('connect', () => { connected = true; sock.setNoDelay(true); holder.sock = sock; onConnect(sock); });
      sock.on('error', () => { /* handled in close */ });
      sock.on('close', () => {
        if (!connected) { if (tries > 0) setTimeout(() => attempt(tries - 1), 100); return; }
        if (holder.sock === sock) holder.sock = null;
        if (!this.closed) onClose();
      });
    };
    attempt(600);
    return holder;
  }

  send(msg) {
    const s = this.ctl && this.ctl.sock;
    if (!s) return false;
    s.write(JSON.stringify(msg) + '\n');
    return true;
  }

  onCtl(data) {
    this.buf += data;
    let nl;
    while ((nl = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, nl);
      this.buf = this.buf.slice(nl + 1);
      let m;
      try { m = JSON.parse(line); } catch (_) { continue; }
      this.onMessage(m);
    }
    if (this.buf.length > 64 * 1024 * 1024) this.buf = '';
  }

  onMessage(m) {
    switch (m.t) {
      case 'ready':
        // the agent (re)started: a terminal it had is gone
        if (this.up) { this.up = false; this.failPending('Linux restarted the agent'); this.emit('restarted'); }
        this.send({ t: 'hello', token: this.token });
        break;
      case 'hello':
        if (m.ok) {
          const first = !this.up;
          this.up = true;
          this.version = m.v || 0;
          if (first) this.emit('up');
        } else {
          this.emit('denied');
        }
        break;
      case 'out': {
        const p = this.pending.get(m.id);
        if (p && p.onData) p.onData(p.dec[m.fd === 2 ? 2 : 1].write(Buffer.from(m.d || '', 'base64')), m.fd === 2 ? 'stderr' : 'stdout');
        break;
      }
      case 'exit': {
        const p = this.pending.get(m.id);
        if (p) {
          this.pending.delete(m.id);
          clearTimeout(p.timer);
          p.resolve({
            code: typeof m.code === 'number' ? m.code : -1,
            stdout: Buffer.from(m.out || '', 'base64').toString('utf8'),
            stderr: Buffer.from(m.err || '', 'base64').toString('utf8'),
            timedOut: !!m.timeout,
          });
        }
        break;
      }
      case 'tty-opened': this.emit('tty-opened', m.pid); break;
      case 'tty-exit': this.emit('tty-exit', m.code); break;
      case 'pong': { const p = this.pending.get('ping' + m.id); if (p) { this.pending.delete('ping' + m.id); p.resolve(true); } break; }
      default: break;
    }
  }

  // Run a bash script as root. Resolves {code, stdout, stderr}; never rejects.
  exec(script, { timeout = 120000, onData } = {}) {
    return new Promise((resolve) => {
      if (!this.up) { resolve({ code: -1, stdout: '', stderr: 'Linux is not running' }); return; }
      const id = this.nextId++;
      const entry = { resolve, onData, dec: { 1: new StringDecoder('utf8'), 2: new StringDecoder('utf8') } };
      // the agent enforces the timeout; this is the safety net if it cannot
      entry.timer = timeout ? setTimeout(() => {
        this.send({ t: 'kill', id });
        this.pending.delete(id);
        resolve({ code: -1, stdout: '', stderr: 'no answer from Linux', timedOut: true });
      }, timeout + 15000) : null;
      this.pending.set(id, entry);
      this.send({ t: 'exec', id, script, timeout: timeout || 0, stream: !!onData });
    });
  }

  ping(ms = 10000) {
    return new Promise((resolve) => {
      if (!this.up) { resolve(false); return; }
      const id = this.nextId++;
      const timer = setTimeout(() => { this.pending.delete('ping' + id); resolve(false); }, ms);
      this.pending.set('ping' + id, { resolve: (v) => { clearTimeout(timer); resolve(v); } });
      this.send({ t: 'ping', id, now: Date.now() / 1000 });   // the agent also sets the clock
    });
  }

  ttyWrite(data) { const s = this.tty && this.tty.sock; if (s) s.write(Buffer.from(String(data), 'utf8')); }

  failPending(reason) {
    for (const [id, p] of this.pending) {
      clearTimeout(p.timer);
      if (String(id).startsWith('ping')) p.resolve(false);
      else p.resolve({ code: -1, stdout: '', stderr: reason });
    }
    this.pending.clear();
  }

  down(reason) {
    const was = this.up;
    this.up = false;
    this.failPending(reason);
    if (was || !this.closed) this.emit('down', reason);
  }

  close() {
    this.closed = true;
    this.up = false;
    this.failPending('Linux was stopped');
    for (const h of [this.ctl, this.tty]) if (h && h.sock) h.sock.destroy();
  }
}

// A terminal session in the virtual machine, shaped like a node-pty process.
class VmTerminal {
  constructor(vm, { user, cols, rows, lang }) {
    this.vm = vm;
    this.dataCbs = [];
    this.exitCbs = [];
    this.exited = false;
    this.pid = 0;
    const link = vm.link;
    this.onTtyData = (d) => { if (!this.exited && d) for (const cb of this.dataCbs) cb(d); };
    // the last output travels on its own connection and may come a moment
    // after the message that the shell has ended
    this.onTtyExit = (code) => setTimeout(() => this.finish(typeof code === 'number' ? code : -1), 150);
    this.onDown = () => this.finish(-1);
    this.onOpened = (pid) => { this.pid = pid; };
    link.on('tty-data', this.onTtyData);
    link.on('tty-exit', this.onTtyExit);
    link.on('tty-opened', this.onOpened);
    link.on('down', this.onDown);
    link.on('restarted', this.onDown);
    if (!link.up || !link.send({ t: 'tty-open', user, cols, rows, lang })) setTimeout(() => this.finish(-1), 0);
  }

  onData(cb) { this.dataCbs.push(cb); return { dispose: () => { this.dataCbs = this.dataCbs.filter((f) => f !== cb); } }; }
  onExit(cb) { this.exitCbs.push(cb); return { dispose: () => { this.exitCbs = this.exitCbs.filter((f) => f !== cb); } }; }
  write(data) { if (!this.exited) this.vm.link.ttyWrite(data); }
  resize(cols, rows) { if (!this.exited) this.vm.link.send({ t: 'tty-resize', cols, rows }); }

  kill() {
    if (this.exited) return;
    this.vm.link.send({ t: 'tty-close' });
    this.detach();
    this.exited = true;
  }

  detach() {
    const link = this.vm.link;
    link.off('tty-data', this.onTtyData);
    link.off('tty-exit', this.onTtyExit);
    link.off('tty-opened', this.onOpened);
    link.off('down', this.onDown);
    link.off('restarted', this.onDown);
  }

  finish(exitCode) {
    if (this.exited) return;
    this.exited = true;
    this.detach();
    for (const cb of this.exitCbs) cb({ exitCode });
  }
}

// A QEMU that this program did not start itself (developer tools attach to a
// test machine that keeps running between commands).
class ExternalProcess extends EventEmitter {
  constructor(pid) {
    super();
    this.pid = pid;
    this.timer = setInterval(() => {
      if (!processAlive(pid)) { clearInterval(this.timer); this.emit('exit', null); }
    }, 1000);
    this.timer.unref();
  }

  kill() { try { process.kill(this.pid); } catch (_) { /* gone */ } }
  stderrText() { return ''; }
}

// The time zone of Windows as an IANA name (e.g. Europe/Berlin), for the clock
// of Linux; '' when unknown.
function hostTimeZone() {
  let tz = '';
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (_) { /* unknown */ }
  return /^[A-Za-z0-9_+-]+(\/[A-Za-z0-9_+-]+){0,2}$/.test(tz) ? tz : '';
}

// ------------------------------------------------------- the machine --
class Vm extends EventEmitter {
  // bundleDir: the Debian image and packages that come with the program
  constructor({ dataDir, qemuDir, bundleDir, log }) {
    super();
    this.dir = path.join(dataDir, 'vm');
    this.qemuDir = qemuDir;
    this.log = log || (() => {});
    this.bundle = readBundle(bundleDir, this.log);
    this.proc = null;
    this.link = null;
    this.accel = null;
    this.state = 'stopped';     // stopped | starting | running | stopping
    this.memMB = Number(process.env.ROOTCAMP_VM_MEMORY) || 1024;
    this.cpus = Number(process.env.ROOTCAMP_VM_CPUS) || 2;
    this.config = this.readConfig();
  }

  file(name) { return path.join(this.dir, name); }
  get qemu() { return path.join(this.qemuDir, 'qemu-system-x86_64.exe'); }
  get qemuImg() { return path.join(this.qemuDir, 'qemu-img.exe'); }
  get running() { return !!this.proc; }

  readConfig() {
    try { return JSON.parse(fs.readFileSync(this.file('vm.json'), 'utf8')); } catch (_) { return {}; }
  }

  saveConfig() {
    fs.mkdirSync(this.dir, { recursive: true });
    const tmp = this.file('vm.json.tmp');
    fs.writeFileSync(tmp, JSON.stringify(this.config, null, 2));
    fs.renameSync(tmp, this.file('vm.json'));
  }

  // What is there: QEMU, a finished setup?
  check() {
    const qemu = fs.existsSync(this.qemu) && fs.existsSync(this.qemuImg);
    const installed = this.config.setup === SETUP_VERSION && !!this.config.user &&
      ['base.qcow2', 'system.qcow2', 'disk.qcow2'].every((f) => fs.existsSync(this.file(f)));
    return { qemu, installed, user: this.config.user || '', folder: this.dir, bundled: !!this.bundle, downloadMB: this.bundle ? 0 : IMAGE_MB };
  }

  img(args) {
    return new Promise((resolve, reject) => {
      execFile(this.qemuImg, args, { cwd: this.dir, windowsHide: true, timeout: 120000 }, (err, stdout, stderr) => {
        if (err) reject(new Error(`qemu-img ${args[0]} failed: ${stderr || err.message}`));
        else resolve(stdout);
      });
    });
  }

  // A QEMU of an earlier run that was left behind (crash): stop it, it holds the disk.
  killStale() {
    let pid = 0;
    try { pid = Number(fs.readFileSync(this.file('qemu.pid'), 'utf8')) || 0; } catch (_) { return; }
    if (pid && processAlive(pid) && processImage(pid).startsWith('qemu-system')) {
      this.log(`stopping a QEMU left over from an earlier run (pid ${pid})`);
      try { process.kill(pid); } catch (_) { /* gone */ }
    }
    try { fs.rmSync(this.file('qemu.pid'), { force: true }); } catch (_) { /* ignore */ }
  }

  // QEMU for Windows cannot open a file whose path has a character outside
  // ASCII in it (ü, é, ß: C:\Users\Jörg\...). QEMU runs in this.dir, so
  // files are named relative to it: the part both paths share drops out.
  qemuPath(p) {
    const rel = path.relative(this.dir, p);
    return rel && !path.isAbsolute(rel) ? rel : p;
  }

  // The firmware folder for -L. When even the relative path to it is not
  // plain ASCII (the program folder has umlauts, the data is elsewhere), a
  // copy of it in this.dir does (740 KB).
  firmwareDir() {
    const src = path.join(this.qemuDir, 'share');
    const rel = this.qemuPath(src);
    if (/^[\x20-\x7e]*$/.test(rel)) return rel;
    syncDir(src, this.file('share'));
    return 'share';
  }

  qemuArgs({ accel, disk, ctlPort, ttyPort, seedPort }) {
    const args = [
      '-L', this.firmwareDir(),
      '-name', 'rootcamp',
      '-machine', 'q35,smm=off,vmport=off',   // smm=off: SeaBIOS hangs in SMM under software emulation
      '-accel', accel === 'whpx' ? 'whpx' : 'tcg,thread=multi',
      '-cpu', 'max',
      '-smp', String(this.cpus),
      '-m', String(this.memMB),
      '-nodefaults', '-no-user-config', '-display', 'none', '-no-reboot',
      '-serial', 'file:' + this.qemuPath(this.file('serial.log')),
      '-drive', `file=${qopt(this.qemuPath(this.file(disk)))},if=virtio,cache=writeback,discard=unmap,detect-zeroes=unmap,format=qcow2`,
      '-netdev', 'user,id=net0', '-device', 'virtio-net-pci,netdev=net0,romfile=',
      '-device', 'virtio-rng-pci',
      '-device', 'virtio-serial-pci,id=vser0',
      '-chardev', `socket,id=llctl,host=127.0.0.1,port=${ctlPort},server=on,wait=off`,
      '-device', 'virtserialport,bus=vser0.0,chardev=llctl,name=org.rootcamp.ctl',
      '-chardev', `socket,id=lltty,host=127.0.0.1,port=${ttyPort},server=on,wait=off`,
      '-device', 'virtserialport,bus=vser0.0,chardev=lltty,name=org.rootcamp.tty',
    ];
    if (seedPort) args.push('-smbios', `type=1,serial=ds=nocloud;s=http://10.0.2.2:${seedPort}/`);
    return args;
  }

  // Start QEMU with one accelerator. Resolves the child process, or null when
  // QEMU gave up at once (hardware acceleration not available).
  launch(accel, opts) {
    return new Promise((resolve) => {
      const args = this.qemuArgs({ accel, ...opts });
      const proc = spawn(this.qemu, args, { windowsHide: true, cwd: this.dir, detached: !!opts.detached, stdio: ['ignore', 'pipe', 'pipe'] });
      let stderr = '';
      let settled = false;
      proc.stderr.on('data', (d) => { stderr += d.toString('utf8'); if (stderr.length > 20000) stderr = stderr.slice(-20000); });
      proc.stdout.on('data', () => { /* nothing expected */ });
      proc.stderrText = () => stderr;
      const early = setTimeout(() => { settled = true; resolve(proc); }, accel === 'whpx' ? 3000 : 1000);
      proc.on('error', (err) => { stderr += String(err); });
      proc.on('exit', (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(early);
        this.log(`QEMU (${accel}) stopped at once (code ${code}): ${stderr.trim().slice(-500)}`);
        proc.failed = stderr.trim() || `exit code ${code}`;
        resolve(null);
      });
    });
  }

  // Boot the machine; resolves when the agent answers. opts.disk, opts.seedPort.
  async start({ disk = 'disk.qcow2', seedPort = 0, timeoutMs, detached = false } = {}) {
    if (this.proc) return;
    this.state = 'starting';
    this.killStale();
    const ctlPort = await freePort();
    const ttyPort = await freePort();
    const forced = (process.env.ROOTCAMP_ACCEL || '').toLowerCase();
    const tries = forced === 'tcg' || this.config.preferTcg ? ['tcg'] : forced === 'whpx' ? ['whpx'] : ['whpx', 'tcg'];
    let proc = null;
    let failure = '';
    for (const accel of tries) {
      this.emit('booting', { accel, step: 'firmware' });
      proc = await this.launch(accel, { disk, ctlPort, ttyPort, seedPort, detached });
      if (proc) { this.accel = accel; break; }
      failure = `QEMU could not start (${accel})`;
    }
    if (!proc) { this.state = 'stopped'; throw new Error(failure); }
    this.proc = proc;
    this.ports = { ctlPort, ttyPort };
    try { fs.writeFileSync(this.file('qemu.pid'), String(proc.pid)); } catch (_) { /* ignore */ }

    const link = new AgentLink({ ctlPort, ttyPort, token: this.config.token, log: this.log });
    this.link = link;
    this.lostSent = false;
    proc.on('exit', (code) => this.onExit(proc, code));
    // when QEMU itself ended, onExit reports it (it can tell a reboot from a shutdown)
    link.on('down', (reason) => setTimeout(() => { if (this.proc === proc) this.lost(reason); }, 1500));
    link.on('restarted', () => this.emit('agent-restarted'));
    link.on('denied', () => this.log('the agent refused the secret'));
    link.connect();

    const tail = this.followSerial();
    const limit = timeoutMs || (this.accel === 'whpx' ? 180000 : 900000);
    const ok = await new Promise((resolve) => {
      const timer = setTimeout(() => done(false), limit);
      const onUp = () => done(true);
      const onExit = () => done(false);
      function done(v) { clearTimeout(timer); link.off('up', onUp); proc.off('exit', onExit); resolve(v); }
      link.on('up', onUp);
      proc.on('exit', onExit);
    });
    tail.stop();
    if (!ok) {
      const why = this.proc ? 'Linux did not answer in time' : `QEMU stopped: ${proc.stderrText().trim().slice(-800) || 'no message'}`;
      const wasWhpx = this.accel === 'whpx';
      await this.kill();
      if (wasWhpx && !forced && !seedPort && !this.config.preferTcg) {
        // hardware acceleration started but Linux never came up: use software emulation from now on
        this.log('no answer with hardware acceleration; switching to software emulation');
        this.config.preferTcg = true;
        this.saveConfig();
        return this.start({ disk, seedPort, timeoutMs, detached });
      }
      this.state = 'stopped';
      throw new Error(why + '\n\n' + this.serialTail());
    }
    this.state = 'running';
    this.emit('booting', { accel: this.accel, step: 'agent' });
    this.startHeartbeat(link);
  }

  // Where a running machine can be reached (for attach()).
  runInfo() {
    return this.proc && this.ports ? { pid: this.proc.pid, accel: this.accel, ...this.ports } : null;
  }

  // Connect to a QEMU that is already running (started detached earlier).
  async attach(run, timeoutMs = 20000) {
    if (this.proc) return true;
    if (!run || !run.pid || !processAlive(run.pid) || !processImage(run.pid).startsWith('qemu-system')) return false;
    const proc = new ExternalProcess(run.pid);
    const link = new AgentLink({ ctlPort: run.ctlPort, ttyPort: run.ttyPort, token: this.config.token, log: this.log });
    this.proc = proc;
    this.link = link;
    this.ports = { ctlPort: run.ctlPort, ttyPort: run.ttyPort };
    this.accel = run.accel;
    this.state = 'starting';
    this.lostSent = false;
    proc.on('exit', (code) => this.onExit(proc, code));
    link.on('down', (reason) => setTimeout(() => { if (this.proc === proc) this.lost(reason); }, 1500));
    link.on('restarted', () => this.emit('agent-restarted'));
    link.connect();
    const ok = await new Promise((resolve) => {
      const timer = setTimeout(() => done(false), timeoutMs);
      const onUp = () => done(true);
      function done(x) { clearTimeout(timer); link.off('up', onUp); resolve(x); }
      link.on('up', onUp);
    });
    if (!ok) { this.detach(); return false; }
    this.state = 'running';
    return true;
  }

  // Leave the machine running and let go of it.
  detach() {
    clearInterval(this.heartbeat);
    if (this.link) this.link.close();
    if (this.proc) {
      if (this.proc.timer) clearInterval(this.proc.timer);
      if (this.proc.stdout) { this.proc.stdout.destroy(); this.proc.stderr.destroy(); this.proc.unref(); }
    }
    this.proc = null;
    this.link = null;
    this.state = 'stopped';
  }

  // The agent answers a ping within seconds even when Linux is busy; when it
  // stays silent (stopped with systemctl, system hangs), tell the app.
  startHeartbeat(link) {
    let misses = 0;
    clearInterval(this.heartbeat);
    link.ping(20000);   // right away: sets the clock of Linux (it may lag after Windows slept)
    this.heartbeat = setInterval(async () => {
      if (this.link !== link || this.state !== 'running') { clearInterval(this.heartbeat); return; }
      if (!link.up) return;   // agent restarting: 'up' follows, or 'down'
      const ok = await link.ping(20000);
      misses = ok ? 0 : misses + 1;
      if (misses >= 2) this.lost('Linux does not answer');
    }, 15000);
  }

  lost(reason) {
    if (this.state !== 'running' || this.lostSent) return;
    this.lostSent = true;
    this.emit('lost', reason);
  }

  // Report boot steps from the console output.
  followSerial() {
    const file = this.file('serial.log');
    let pos = 0;
    let text = '';
    const steps = [['Linux version', 'kernel'], ['systemd[1]', 'system'], ['Welcome to', 'system']];
    let reached = '';
    const timer = setInterval(() => {
      let buf;
      try { buf = fs.readFileSync(file); } catch (_) { return; }
      if (buf.length <= pos) return;
      text = (text + buf.subarray(pos).toString('utf8')).slice(-4000);
      pos = buf.length;
      for (const [mark, step] of steps) {
        if (text.includes(mark) && reached !== step && !(reached === 'system' && step === 'kernel')) {
          reached = step;
          this.emit('booting', { accel: this.accel, step });
        }
      }
    }, 300);
    return { stop: () => clearInterval(timer) };
  }

  serialTail(lines = 25) {
    try {
      const t = fs.readFileSync(this.file('serial.log'), 'utf8').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\r/g, '');
      return t.split('\n').filter((l) => l.trim()).slice(-lines).join('\n');
    } catch (_) { return ''; }
  }

  onExit(proc, code) {
    if (this.proc !== proc) return;
    this.proc = null;
    clearInterval(this.heartbeat);
    try { fs.rmSync(this.file('qemu.pid'), { force: true }); } catch (_) { /* ignore */ }
    if (this.link) { this.link.close(); }
    const wasRunning = this.state === 'running';
    const tail = this.serialTail(5);
    if (wasRunning && /reboot: Restarting system/.test(tail)) {
      // "sudo reboot" inside Linux: QEMU ends (-no-reboot); the app starts it again
      this.state = 'stopped';
      this.emit('stopped', code);
      this.emit('reboot');
      return;
    }
    if (wasRunning) this.lost(/reboot: Power down/.test(tail) ? 'Linux was shut down' : `QEMU stopped (code ${code})`);
    this.state = 'stopped';
    this.emit('stopped', code);
  }

  async kill() {
    const proc = this.proc;
    if (!proc) return;
    this.state = 'stopping';
    const gone = new Promise((r) => proc.once('exit', r));
    try { proc.kill(); } catch (_) { /* gone */ }
    await Promise.race([gone, sleep(5000)]);
  }

  // Shut Linux down properly; kill QEMU if that takes too long.
  async stop(timeoutMs = 30000) {
    const proc = this.proc;
    if (!proc) return;
    this.state = 'stopping';
    const gone = new Promise((r) => proc.once('exit', r));
    if (this.link && this.link.up) this.link.send({ t: 'poweroff' });
    else { await this.kill(); return; }
    const t = await Promise.race([gone.then(() => 'ok'), sleep(timeoutMs).then(() => 'late')]);
    if (t === 'late') { this.log('Linux did not shut down in time: stopping QEMU'); await this.kill(); }
  }

  // ------------------------------------------------- what the app uses --
  runAsRoot(script, opts = {}) {
    if (!this.link) return Promise.resolve({ code: -1, stdout: '', stderr: 'Linux is not running' });
    return this.link.exec(script, opts);
  }

  // lang '' = the language setting of the Linux system (/etc/default/locale)
  spawnShell({ user, cols = 100, rows = 30, lang = '' }) {
    return new VmTerminal(this, { user, cols, rows, lang });
  }

  async info() {
    const who = /^[a-z_][a-z0-9_-]{0,31}$/.test(this.config.user || '') ? this.config.user : '1000';
    const r = await this.runAsRoot(
      `u=$(getent passwd ${who} | cut -d: -f1); h=$(getent passwd ${who} | cut -d: -f6);` +
      ' p=$(cat /var/lib/rootcamp/provisioned 2>/dev/null);' +
      ' printf "%s\\n%s\\n%s\\n" "$u" "$h" "$p"',
      { timeout: 60000 },
    );
    const [user, home, provisioned] = r.stdout.split('\n');
    return { ok: r.code === 0, user: user || '', home: home || '', provisioned: provisioned || '' };
  }

  // Copy the helper files of the app into Linux (at every start). Resolves
  // true when agent.py changed: the agent then restarts within a few seconds.
  async installHelpers() {
    const tag = '__LL_EOF_' + crypto.randomBytes(8).toString('hex') + '__';
    let script = `set -e\nmkdir -p ${LIB}\nchanged=0\n`;
    for (const [name, mode] of HELPERS) {
      const content = readLinuxFile(name).replace(/\n$/, '');
      const target = `${LIB}/${name}`;
      script += `cat > '${target}.new' <<'${tag}'\n${content}\n${tag}\nchmod ${mode} '${target}.new'\n` +
        `if cmp -s '${target}.new' '${target}'; then rm -f '${target}.new'; else mv -f '${target}.new' '${target}'${name === 'agent.py' ? '; changed=1' : ''}; fi\n`;
    }
    const unit = readLinuxFile('rootcamp-agent.service').replace(/\n$/, '');
    script += `cat > /etc/systemd/system/rootcamp-agent.service.new <<'${tag}'\n${unit}\n${tag}\n` +
      'if cmp -s /etc/systemd/system/rootcamp-agent.service.new /etc/systemd/system/rootcamp-agent.service; then\n' +
      '  rm -f /etc/systemd/system/rootcamp-agent.service.new\n' +
      'else mv -f /etc/systemd/system/rootcamp-agent.service.new /etc/systemd/system/rootcamp-agent.service; systemctl daemon-reload; changed=1; fi\n' +
      // restart the agent a moment later, after this script has answered
      'if [ "$changed" = 1 ]; then systemd-run --quiet --on-active=2 --timer-property=AccuracySec=100ms systemctl restart rootcamp-agent.service || true; echo AGENT-UPDATE; fi\n';
    const r = await this.runAsRoot(script, { timeout: 60000 });
    if (r.code !== 0) throw new Error('installing the helper files failed: ' + r.stderr);
    return r.stdout.includes('AGENT-UPDATE');
  }

  // At every app start: refresh helper files, re-enable the integration.
  async ensure() {
    const updated = await this.installHelpers();
    if (updated) await this.waitAgentRestart();
    const user = /^[a-z_][a-z0-9_-]{0,31}$/.test(this.config.user || '') ? this.config.user : '';
    const r = await this.runAsRoot(`LL_TZ='${hostTimeZone()}' LL_USER='${user}' bash ${LIB}/ensure.sh`, { timeout: 60000 });
    return r.code === 0;
  }

  waitAgentRestart(ms = 30000) {
    const link = this.link;
    return new Promise((resolve) => {
      let restarted = false;
      const timer = setTimeout(done, ms);
      function onRestart() { restarted = true; }
      function onUp() { if (restarted) done(); }
      function done() { clearTimeout(timer); link.off('restarted', onRestart); link.off('up', onUp); resolve(); }
      link.on('restarted', onRestart);
      link.on('up', onUp);
    });
  }

  // ------------------------------------------------------------ setup --
  // base.qcow2: a copy of the image that came with the program, or a download.
  async prepareImage({ onStage, onProgress }) {
    const target = this.file('base.qcow2');
    if (fs.existsSync(target)) return;
    const local = process.env.ROOTCAMP_IMAGE;   // developers: a copy on disk
    if (!(local && fs.existsSync(local)) && this.bundle) {
      onStage('copy');
      const got = await copyAndHash(path.join(this.bundle.dir, this.bundle.image.file), target + '.part', onProgress);
      if (got !== this.bundle.image.sha512) {
        fs.rmSync(target + '.part', { force: true });
        throw new Error('the Debian image in the program folder is damaged (checksum mismatch); please download Rootcamp again');
      }
      this.config.image = this.bundle.image.file;
      this.config.imageSha512 = got;
      this.saveConfig();
      fs.renameSync(target + '.part', target);
      return;
    }
    onStage('download');
    if (local && fs.existsSync(local)) {
      delete this.config.imageSha512;
      fs.copyFileSync(local, target + '.part');
    } else {
      const sums = await fetchText(IMAGE_DIR_URL + 'SHA512SUMS');
      const line = sums.split('\n').map((l) => l.trim().split(/\s+/)).find((p) => p[1] === IMAGE_NAME || p[1] === '*' + IMAGE_NAME);
      if (!line || !/^[0-9a-f]{128}$/i.test(line[0])) throw new Error('no checksum for ' + IMAGE_NAME + ' in SHA512SUMS');
      this.config.imageSha512 = line[0].toLowerCase();
      this.saveConfig();
      await download(IMAGE_DIR_URL + IMAGE_NAME, target + '.part', onProgress);
    }
    onStage('verify');
    if (this.config.imageSha512) {
      const got = await sha512(target + '.part');
      if (got !== this.config.imageSha512) {
        fs.rmSync(target + '.part', { force: true });
        throw new Error('the downloaded Debian image is damaged (checksum mismatch); please try again');
      }
    }
    fs.renameSync(target + '.part', target);
  }

  // A tiny web server for cloud-init in the first start: it hands over the
  // agent and its secret (the virtual machine reaches it as 10.0.2.2).
  seedServer() {
    const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
    const userData = [
      '#cloud-config',
      'hostname: rootcamp',
      'fqdn: rootcamp',
      'manage_etc_hosts: true',
      'users: []',
      'disable_root: true',
      'ssh_pwauth: true',
      'package_update: false',
      'package_upgrade: false',
      'write_files:',
      `  - path: ${LIB}/agent.py`,
      "    permissions: '0755'",
      '    encoding: b64',
      `    content: ${b64(readLinuxFile('agent.py'))}`,
      '  - path: /etc/systemd/system/rootcamp-agent.service',
      "    permissions: '0644'",
      '    encoding: b64',
      `    content: ${b64(readLinuxFile('rootcamp-agent.service'))}`,
      '  - path: /etc/rootcamp/agent.token',
      "    permissions: '0600'",
      `    content: ${this.config.token}`,
      'runcmd:',
      '  - [systemctl, daemon-reload]',
      '  - [systemctl, enable, --now, rootcamp-agent.service]',
      '',
    ].join('\n');
    const files = {
      '/meta-data': 'instance-id: rootcamp-1\nlocal-hostname: rootcamp\n',
      '/user-data': userData,
      '/vendor-data': '',
      '/network-config': 'version: 2\nethernets:\n  nics:\n    match:\n      name: "e*"\n    dhcp4: true\n',
    };
    return new Promise((resolve, reject) => {
      const srv = http.createServer((req, res) => {
        const p = (req.url || '').split('?')[0];
        if (Object.prototype.hasOwnProperty.call(files, p)) { res.end(files[p]); return; }
        res.statusCode = 404;
        res.end();
      });
      srv.on('error', reject);
      srv.listen(0, '127.0.0.1', () => resolve({ port: srv.address().port, close: () => srv.close() }));
    });
  }

  // .deb files that came with the program (bundle folder sub), into the
  // virtual machine's folder dir: a few MB over the agent's line, checked
  // with their SHA-256 sums on both sides. Returns dir.
  async pushDebs(list, sub, dir) {
    let r = await this.runAsRoot(`rm -rf '${dir}' && mkdir -p '${dir}' && chmod 755 '${dir}'`, { timeout: 60000 });
    if (r.code !== 0) throw new Error('preparing the package folder failed: ' + r.stderr);
    const sums = [];
    for (const p of list) {
      const data = fs.readFileSync(path.join(this.bundle.dir, sub, p.file));
      if (crypto.createHash('sha256').update(data).digest('hex') !== p.sha256) {
        throw new Error(`the package ${p.file} in the program folder is damaged (checksum mismatch); please download Rootcamp again`);
      }
      const tag = '__LL_DEB_' + crypto.randomBytes(8).toString('hex') + '__';
      r = await this.runAsRoot(`base64 -d > '${dir}/${p.file}' <<'${tag}'\n${data.toString('base64')}\n${tag}\n`, { timeout: 300000 });
      if (r.code !== 0) throw new Error(`copying ${p.file} into Linux failed: ${r.stderr}`);
      sums.push(`${p.sha256}  ${dir}/${p.file}`);
    }
    r = await this.runAsRoot(`sha256sum --quiet -c <<'EOF'\n${sums.join('\n')}\nEOF\n`, { timeout: 120000 });
    if (r.code !== 0) throw new Error('the packages did not arrive intact in Linux: ' + (r.stdout + r.stderr).slice(-1000));
    return dir;
  }

  // The first start of a new system.qcow2 on base.qcow2: cloud-init hands
  // over the agent and its secret, then the helper files are copied in.
  // Linux keeps running.
  async firstBoot() {
    for (const f of ['system.qcow2', 'disk.qcow2']) fs.rmSync(this.file(f), { force: true });
    this.config = { ...this.config, setup: 0, user: '', token: crypto.randomBytes(24).toString('hex'), created: new Date().toISOString() };
    delete this.config.preferTcg;
    this.saveConfig();
    const seed = await this.seedServer();
    try {
      for (let attempt = 1; ; attempt++) {
        fs.rmSync(this.file('system.qcow2'), { force: true });
        await this.img(['create', '-q', '-f', 'qcow2', '-b', 'base.qcow2', '-F', 'qcow2', 'system.qcow2', DISK_SIZE]);
        try {
          await this.start({ disk: 'system.qcow2', seedPort: seed.port });
          break;
        } catch (err) {
          // hardware acceleration did not work out: once more with software emulation
          if (attempt > 1 || this.accel !== 'whpx' || process.env.ROOTCAMP_ACCEL) throw err;
          this.log('first start with hardware acceleration failed; trying software emulation');
          this.config.preferTcg = true;
          this.saveConfig();
        }
      }
    } finally {
      seed.close();
    }
    await this.installHelpers();
  }

  // The whole first setup. user/password: the learner's Linux account.
  async install({ user, password }, { onStage = () => {}, onProgress = () => {}, onLog = () => {} } = {}) {
    if (!/^[a-z_][a-z0-9_-]{0,31}$/.test(user || '')) throw new Error('invalid user name');
    if (!password || /[\r\n]/.test(password)) throw new Error('invalid password');
    if (this.proc) await this.stop();
    fs.mkdirSync(this.dir, { recursive: true });
    await this.prepareImage({ onStage, onProgress });

    onStage('firstboot');
    await this.firstBoot();

    onStage('configure');
    // with the packages that came with the program, nothing is downloaded
    let env = '';
    if (this.bundle && this.bundle.packages.length) env += `LL_PACKAGES_DIR='${await this.pushDebs(this.bundle.packages, 'packages', PACKAGES_DIR)}' `;
    if (this.bundle && this.bundle.repo.length) env += `LL_REPO_DIR='${await this.pushDebs(this.bundle.repo, 'repo', REPO_DIR)}' `;
    const tag = '__LL_PW_' + crypto.randomBytes(8).toString('hex') + '__';
    const p = await this.runAsRoot(`${env}bash ${LIB}/provision.sh '${user}' <<'${tag}'\n${password}\n${tag}\n`,
      { timeout: 3600000, onData: (t) => onLog(t) });
    if (p.code !== 0) throw new Error('configuration failed:\n' + (p.stdout + p.stderr).slice(-3000));

    onStage('finish');
    await this.stop(120000);
    await this.img(['create', '-q', '-f', 'qcow2', '-b', 'system.qcow2', '-F', 'qcow2', 'disk.qcow2', DISK_SIZE]);
    this.config.setup = SETUP_VERSION;
    this.config.user = user;
    this.saveConfig();
    onStage('done');
  }

  // Back to the state right after the setup (keeps the account).
  async resetDisk() {
    if (this.proc) await this.stop();
    fs.rmSync(this.file('disk.qcow2'), { force: true });
    await this.img(['create', '-q', '-f', 'qcow2', '-b', 'system.qcow2', '-F', 'qcow2', 'disk.qcow2', DISK_SIZE]);
  }

  // Everything away (a completely new setup follows).
  async remove() {
    if (this.proc) await this.stop();
    for (const f of ['disk.qcow2', 'system.qcow2', 'vm.json', 'serial.log']) fs.rmSync(this.file(f), { force: true });
    this.config = {};
  }
}

module.exports = { Vm, IMAGE_MB, SETUP_VERSION, readBundle, LIB };
