#!/usr/bin/env node
'use strict';
// Fetches a minimal, portable QEMU for Windows into vendor/qemu: the x86_64
// system emulator, qemu-img, the DLLs they really load and the firmware files.
// Everything comes from the official MSYS2 repository (repo.msys2.org); every
// package is checked against the SHA-256 sum in the repository database.
// License texts and a list of source packages are copied next to it, as the
// GPL/LGPL require when the binaries are passed on.
//
//   node tools/fetch-qemu.js            (needs Node.js 22.15 or newer for zstd)

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const REPO = 'https://repo.msys2.org/mingw/ucrt64/';
const SOURCES = 'https://repo.msys2.org/mingw/sources/';
const PREFIX = 'ucrt64/';
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'vendor', 'qemu');
const CACHE = path.join(ROOT, '_dev', 'msys2-cache');
const PROGRAMS = ['bin/qemu-system-x86_64.exe', 'bin/qemu-img.exe'];
// DLLs that every Windows has, even though some MSYS2 packages ship their own
// copy (Mesa's opengl32.dll alone would pull in 170 MB of LLVM)
const WINDOWS_DLLS = new Set(['opengl32.dll', 'glu32.dll', 'dbghelp.dll', 'd3dcompiler_47.dll', 'dwrite.dll', 'd3d9.dll', 'd3d11.dll', 'd3d12.dll', 'dxgi.dll']);
// DLLs that are loaded at run time instead of being imported (sdl2-compat
// loads SDL3 and shows an error box when it is missing)
const RUNTIME_DLLS = ['SDL3.dll'];
// firmware for a PC with SeaBIOS, virtio devices and no screen
const FIRMWARE = /^share\/qemu\/(bios-256k\.bin|bios\.bin|kvmvapic\.bin|linuxboot(_dma)?\.bin|multiboot(_dma)?\.bin|pvh\.bin|efi-virtio\.rom|pxe-virtio\.rom|vgabios-stdvga\.bin|vgabios\.bin|keymaps\/en-us)$/;

if (typeof zlib.zstdDecompressSync !== 'function') {
  console.error('This script needs Node.js 22.15 or newer (zstd support).');
  process.exit(1);
}

async function download(url) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

async function cached(name, url, sha256) {
  fs.mkdirSync(CACHE, { recursive: true });
  const file = path.join(CACHE, name);
  if (fs.existsSync(file)) {
    const buf = fs.readFileSync(file);
    if (!sha256 || crypto.createHash('sha256').update(buf).digest('hex') === sha256) return buf;
  }
  process.stdout.write(`  downloading ${name} ... `);
  const buf = await download(url);
  if (sha256) {
    const got = crypto.createHash('sha256').update(buf).digest('hex');
    if (got !== sha256) throw new Error(`${name}: SHA-256 mismatch (expected ${sha256}, got ${got})`);
  }
  fs.writeFileSync(file, buf);
  console.log(`${(buf.length / 1048576).toFixed(1)} MB`);
  return buf;
}

// minimal tar reader (ustar, GNU long names, pax paths)
function* tarEntries(buf) {
  const str = (b, o, n) => { const s = b.subarray(o, o + n); const z = s.indexOf(0); return s.toString('utf8', 0, z < 0 ? n : z); };
  let off = 0;
  let longName = null;
  while (off + 512 <= buf.length) {
    const h = buf.subarray(off, off + 512);
    if (h[0] === 0) break;
    const size = parseInt(str(h, 124, 12).trim() || '0', 8);
    const type = String.fromCharCode(h[156] || 48);
    const prefix = str(h, 345, 155);
    const data = buf.subarray(off + 512, off + 512 + size);
    off += 512 + Math.ceil(size / 512) * 512;
    if (type === 'L') { longName = str(data, 0, data.length); continue; }
    if (type === 'x') { const m = /\d+ path=([^\n]*)\n/.exec(data.toString('utf8')); longName = m ? m[1] : longName; continue; }
    if (type === 'g') continue;
    const name = longName || (prefix ? `${prefix}/${str(h, 0, 100)}` : str(h, 0, 100));
    longName = null;
    yield { name, type, data, link: str(h, 157, 100) };
  }
}

// names of the DLLs a Windows program or DLL imports (normal and delay-loaded)
function peImports(buf) {
  if (buf.length < 0x40 || buf.readUInt16LE(0) !== 0x5a4d) return [];
  const pe = buf.readUInt32LE(0x3c);
  if (buf.toString('latin1', pe, pe + 4) !== 'PE\0\0') return [];
  const coff = pe + 4;
  const nSec = buf.readUInt16LE(coff + 2);
  const optSize = buf.readUInt16LE(coff + 16);
  const opt = coff + 20;
  const dd = opt + (buf.readUInt16LE(opt) === 0x20b ? 112 : 96);
  const secs = [];
  for (let i = 0, s = opt + optSize; i < nSec; i++, s += 40) {
    secs.push({ va: buf.readUInt32LE(s + 12), vs: buf.readUInt32LE(s + 8), raw: buf.readUInt32LE(s + 20), rs: buf.readUInt32LE(s + 16) });
  }
  const off = (rva) => { for (const x of secs) if (rva >= x.va && rva < x.va + Math.max(x.vs, x.rs)) return rva - x.va + x.raw; return -1; };
  const cstr = (o) => { let e = o; while (e < buf.length && buf[e]) e++; return buf.toString('latin1', o, e); };
  const names = new Set();
  const imp = buf.readUInt32LE(dd + 8);
  for (let d = imp ? off(imp) : -1; d > 0; d += 20) {
    const n = buf.readUInt32LE(d + 12);
    if (!n) break;
    names.add(cstr(off(n)));
  }
  const delay = buf.readUInt32LE(dd + 13 * 8);
  for (let d = delay ? off(delay) : -1; d > 0; d += 32) {
    const n = buf.readUInt32LE(d + 4);
    if (!n) break;
    names.add(cstr(off(n)));
  }
  return [...names];
}

function parseDesc(text) {
  const out = {};
  let key = null;
  for (const line of text.split('\n')) {
    const m = /^%([A-Z0-9]+)%$/.exec(line);
    if (m) { key = m[1]; out[key] = []; continue; }
    if (key && line) out[key].push(line);
  }
  return out;
}

async function main() {
  console.log('Reading the MSYS2 package database ...');
  const db = zlib.zstdDecompressSync(await download(REPO + 'ucrt64.files'));
  const pkgs = new Map();          // name -> { name, version, base, filename, sha256, files[] }
  for (const e of tarEntries(db)) {
    const m = /^([^/]+)\/(desc|files)$/.exec(e.name);
    if (!m) continue;
    const d = parseDesc(e.data.toString('utf8'));
    const p = pkgs.get(m[1]) || {};
    if (m[2] === 'desc') Object.assign(p, { name: d.NAME[0], version: d.VERSION[0], base: (d.BASE || d.NAME)[0], filename: d.FILENAME[0], sha256: d.SHA256SUM[0], license: (d.LICENSE || []).join(' ') });
    else p.files = d.FILES || [];
    pkgs.set(m[1], p);
  }
  const byDll = new Map();         // dll name (lower case) -> package
  for (const p of pkgs.values()) {
    for (const f of p.files || []) {
      const m = /^ucrt64\/bin\/([^/]+\.dll)$/i.exec(f);
      if (m) byDll.set(m[1].toLowerCase(), p);
    }
  }
  // the packages that contain the programs (qemu-img lives in a package of its own)
  const owner = (rel) => [...pkgs.values()].find((p) => (p.files || []).includes(PREFIX + rel));
  const qemu = owner(PROGRAMS[0]);
  if (!qemu) throw new Error('no package contains ' + PROGRAMS[0]);
  console.log(`QEMU ${qemu.version}`);

  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  const used = new Map();          // package name -> package
  const contents = new Map();      // package name -> Map(path -> data)
  async function load(p) {
    if (contents.has(p.name)) return contents.get(p.name);
    const raw = await cached(p.filename, REPO + p.filename, p.sha256);
    const files = new Map();
    const links = [];
    for (const e of tarEntries(zlib.zstdDecompressSync(raw))) {
      if (e.type === '0' || e.type === '\0') files.set(e.name, e.data);
      else if (e.type === '1') links.push([e.name, e.link]);
      else if (e.type === '2') links.push([e.name, path.posix.join(path.posix.dirname(e.name), e.link)]);
    }
    for (const [name, target] of links) if (files.has(target)) files.set(name, files.get(target));
    contents.set(p.name, files);
    used.set(p.name, p);
    return files;
  }
  const write = (rel, data) => {
    const dest = path.join(OUT, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, data);
  };

  const qfiles = await load(qemu);
  const queue = [];
  for (const prog of PROGRAMS) {
    const p = owner(prog);
    if (!p) throw new Error('no package contains ' + prog);
    const data = (await load(p)).get(PREFIX + prog);
    write(path.basename(prog), data);
    queue.push(...peImports(data));
  }
  for (const [name, data] of qfiles) {
    const rel = name.slice(PREFIX.length);
    if (FIRMWARE.test(rel)) write(path.join('share', rel.slice('share/qemu/'.length)), data);
  }
  // the DLLs, recursively; DLLs no package provides belong to Windows itself
  queue.push(...RUNTIME_DLLS);
  const done = new Set();
  while (queue.length) {
    const dll = queue.shift().toLowerCase();
    if (done.has(dll) || WINDOWS_DLLS.has(dll)) continue;
    done.add(dll);
    const p = byDll.get(dll);
    if (!p) continue;
    const files = await load(p);
    const key = [...files.keys()].find((k) => k.toLowerCase() === `${PREFIX}bin/${dll}`);
    if (!key) { console.warn(`  warning: ${dll} not found in ${p.name}`); continue; }
    const data = files.get(key);
    write(path.basename(key), data);
    queue.push(...peImports(data));
  }
  // licenses and sources
  let sources = 'QEMU for Rootcamp - binaries from the MSYS2 project (https://www.msys2.org)\n' +
    'Every package below is free software. Its complete source code is available at the URL given.\n\n';
  for (const p of [...used.values()].sort((a, b) => a.name.localeCompare(b.name))) {
    sources += `${p.name} ${p.version}\n  license: ${p.license}\n  source:  ${SOURCES}${p.base}-${p.version}.src.tar.zst\n\n`;
    for (const [name, data] of contents.get(p.name)) {
      const m = new RegExp(`^${PREFIX}share/licenses/([^/]+)/(.+)$`).exec(name);
      if (m) write(path.join('licenses', m[1], m[2]), data);
    }
  }
  write('SOURCES.txt', sources);
  const total = fs.readdirSync(OUT).filter((f) => /\.(exe|dll)$/i.test(f))
    .reduce((a, f) => a + fs.statSync(path.join(OUT, f)).size, 0);
  console.log(`Done: ${used.size} packages, ${(total / 1048576).toFixed(1)} MB of programs and DLLs in vendor/qemu`);
}

if (require.main === module) main().catch((err) => { console.error(err); process.exit(1); });
module.exports = { peImports, tarEntries };
