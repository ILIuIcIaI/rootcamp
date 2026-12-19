#!/usr/bin/env node
'use strict';
// The exact third-party files of a release, so that anyone (and the release
// build on GitHub) can put together the same vendor/ folder that was tested:
//
//   tools/vendor-lock.json  every file of vendor/ with its size and SHA-256,
//                           and where it comes from: a file inside an official
//                           MSYS2 package, a file from Debian's servers, or a
//                           text that tools/fetch-qemu.js or tools/fetch-debian.js
//                           wrote (kept in the lock itself)
//
//   node tools/vendor-lock.js make           writes the lock from vendor/ and the
//                                            download cache _dev/msys2-cache
//   node tools/vendor-lock.js check          compares vendor/ with the lock
//   node tools/vendor-lock.js fetch [DIR]    builds vendor/ (or DIR, which must not
//                                            exist yet) from the lock: downloads
//                                            every file and refuses any difference
//
// Needs Node.js 22.15 or newer (zstd).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { tarEntries } = require('./fetch-qemu');

const ROOT = path.join(__dirname, '..');
const VENDOR = path.join(ROOT, 'vendor');
const LOCK = path.join(__dirname, 'vendor-lock.json');
const MSYS2 = ['https://repo.msys2.org/mingw/ucrt64/', 'https://mirror.msys2.org/mingw/ucrt64/'];
const TEXTS = ['qemu/SOURCES.txt', 'debian/SOURCES.txt', 'debian/bundle.json'];

const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const sha1 = (b) => crypto.createHash('sha1').update(b).digest('hex');
const fail = (msg) => { console.error('vendor-lock: ' + msg); process.exit(1); };

function walk(dir, base = dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, base, out);
    else out.push(path.relative(base, p).split(path.sep).join('/'));
  }
  return out.sort();
}

// where Debian keeps a package: pool/main/<l or libx>/<source>/<file>
const pool = (source, file) => `${source.startsWith('lib') ? source.slice(0, 4) : source[0]}/${source}/${file}`;

function make() {
  const files = walk(VENDOR);
  const lock = {
    about: 'The third-party files of Rootcamp (vendor/): made by tools/vendor-lock.js, used by the release build.',
    archives: {},
    files: [],
  };
  // every file inside the MSYS2 packages of the cache, by content
  const cache = path.join(ROOT, '_dev', 'msys2-cache');
  const members = new Map();       // sha256 -> [{ archive, name }]
  const archives = new Map();      // archive -> { size, sha256 }
  for (const a of fs.readdirSync(cache).filter((f) => f.endsWith('.pkg.tar.zst')).sort()) {
    const raw = fs.readFileSync(path.join(cache, a));
    archives.set(a, { size: raw.length, sha256: sha256(raw) });
    for (const e of tarEntries(zlib.zstdDecompressSync(raw))) {
      if (e.type !== '0' && e.type !== '\0') continue;
      const h = sha256(e.data);
      if (!members.has(h)) members.set(h, []);
      members.get(h).push({ archive: a, name: e.name });
    }
  }
  const bundle = JSON.parse(fs.readFileSync(path.join(VENDOR, 'debian', 'bundle.json'), 'utf8'));
  const debs = new Map();
  for (const kind of ['packages', 'repo']) for (const p of bundle[kind]) debs.set(`debian/${kind}/${p.file}`, p);
  const imageUrl = bundle.image.url;

  for (const rel of files) {
    const data = fs.readFileSync(path.join(VENDOR, rel));
    const entry = { path: rel, size: data.length, sha256: sha256(data) };
    if (TEXTS.includes(rel)) {
      entry.text = data.toString('utf8');
      if (!Buffer.from(entry.text, 'utf8').equals(data)) fail(rel + ' is not plain UTF-8 text');
    } else if (rel.startsWith('qemu/')) {
      const inner = rel.slice('qemu/'.length);
      const want = inner.startsWith('licenses/') ? 'ucrt64/share/' + inner : null;
      const found = members.get(entry.sha256) || [];
      const m = found.find((x) => want && x.name === want)
        || found.find((x) => x.name.endsWith('/' + inner))
        || found.find((x) => path.posix.basename(x.name) === path.posix.basename(inner))
        || found[0];
      if (!m) fail(`${rel}: in none of the packages in _dev/msys2-cache`);
      entry.archive = m.archive;
      entry.member = m.name;
      const a = archives.get(m.archive);
      lock.archives[m.archive] = { size: a.size, sha256: a.sha256, urls: MSYS2.map((u) => u + m.archive) };
    } else if (debs.has(rel)) {
      const p = debs.get(rel);
      if (p.sha256 !== entry.sha256) fail(`${rel}: differs from bundle.json`);
      entry.urls = [
        `https://deb.debian.org/debian/pool/main/${pool(p.source, p.file)}`,
        `https://security.debian.org/debian-security/pool/updates/main/${pool(p.source, p.file)}`,
        `https://snapshot.debian.org/file/${sha1(data)}`,
      ];
    } else if (rel === `debian/${bundle.image.file}`) {
      if (crypto.createHash('sha512').update(data).digest('hex') !== bundle.image.sha512) fail(rel + ': SHA-512 differs from bundle.json');
      entry.urls = [imageUrl];
    } else if (rel === `debian/${bundle.image.file.replace(/\.qcow2$/, '.json')}`) {
      entry.urls = [imageUrl.replace(/\.qcow2$/, '.json')];
    } else {
      fail(`${rel}: no known source; run tools/fetch-qemu.js and tools/fetch-debian.js again`);
    }
    lock.files.push(entry);
  }
  // keep the archives in a stable order
  lock.archives = Object.fromEntries(Object.entries(lock.archives).sort(([a], [b]) => a.localeCompare(b)));
  fs.writeFileSync(LOCK, JSON.stringify(lock, null, 1) + '\n');
  const total = lock.files.reduce((s, f) => s + f.size, 0);
  console.log(`${lock.files.length} files (${(total / 1048576).toFixed(1)} MB) from ${Object.keys(lock.archives).length} MSYS2 packages and Debian -> tools/vendor-lock.json`);
}

function readLock() {
  return JSON.parse(fs.readFileSync(LOCK, 'utf8'));
}

function check(dir = VENDOR) {
  const lock = readLock();
  const want = new Map(lock.files.map((f) => [f.path, f]));
  const have = fs.existsSync(dir) ? walk(dir) : [];
  const problems = [];
  for (const rel of have) {
    const f = want.get(rel);
    if (!f) { problems.push('not in the lock: ' + rel); continue; }
    const data = fs.readFileSync(path.join(dir, rel));
    if (data.length !== f.size || sha256(data) !== f.sha256) problems.push('differs: ' + rel);
  }
  for (const rel of want.keys()) if (!have.includes(rel)) problems.push('missing: ' + rel);
  if (problems.length) fail(problems.slice(0, 30).join('\n  ') + (problems.length > 30 ? `\n  ... ${problems.length - 30} more` : ''));
  console.log(`${dir}: all ${have.length} files match the lock`);
}

async function download(urls, want, label) {
  let last = 'no address';
  for (const url of urls) {
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(20 * 60 * 1000) });
        if (!r.ok) { last = `${url}: HTTP ${r.status}`; if (r.status === 404) break; continue; }
        const buf = Buffer.from(await r.arrayBuffer());
        if (sha256(buf) === want) return buf;
        last = `${url}: other content (SHA-256 differs)`;
        break;
      } catch (e) {
        last = `${url}: ${e.message}`;
      }
    }
  }
  throw new Error(`${label}: not available (${last})`);
}

// runs fn on every item, at most n at a time
async function pool2(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const item = items[i++]; await fn(item); }
  }));
}

async function fetchAll(dir = VENDOR) {
  const lock = readLock();
  if (fs.existsSync(dir) && fs.readdirSync(dir).length) fail(`${dir} exists and is not empty; remove it first`);
  const tmp = dir + '.part';
  fs.rmSync(tmp, { recursive: true, force: true });
  const put = (f, data) => {
    if (!data || data.length !== f.size || sha256(data) !== f.sha256) throw new Error(`${f.path}: SHA-256 differs from the lock`);
    const out = path.join(tmp, ...f.path.split('/'));
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, data);
  };
  // files inside MSYS2 packages: each package once
  const byArchive = new Map();
  for (const f of lock.files) if (f.archive) {
    if (!byArchive.has(f.archive)) byArchive.set(f.archive, []);
    byArchive.get(f.archive).push(f);
  }
  let done = 0;
  await pool2([...byArchive.keys()], 6, async (name) => {
    const a = lock.archives[name];
    const raw = await download(a.urls, a.sha256, name);
    const wanted = new Map();       // member -> the files made from it (one member can make several)
    for (const f of byArchive.get(name)) wanted.set(f.member, [...(wanted.get(f.member) || []), f]);
    for (const e of tarEntries(zlib.zstdDecompressSync(raw))) {
      const fs2 = wanted.get(e.name);
      if (fs2) { for (const f of fs2) put(f, e.data); wanted.delete(e.name); }
    }
    if (wanted.size) throw new Error(`${name}: lacks ${[...wanted.keys()].join(', ')}`);
    done++;
  });
  console.log(`${done} MSYS2 packages unpacked`);
  // files from Debian's servers
  const direct = lock.files.filter((f) => f.urls);
  await pool2(direct, 4, async (f) => put(f, await download(f.urls, f.sha256, f.path)));
  console.log(`${direct.length} files from Debian`);
  for (const f of lock.files) if (f.text !== undefined) put(f, Buffer.from(f.text, 'utf8'));
  check(tmp);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.renameSync(tmp, dir);
  console.log(`vendor folder ready: ${dir}`);
}

const [cmd, arg] = process.argv.slice(2);
if (cmd === 'make') make();
else if (cmd === 'check') check(arg ? path.resolve(arg) : VENDOR);
else if (cmd === 'fetch') fetchAll(arg ? path.resolve(arg) : VENDOR).catch((e) => fail(e.message));
else fail('usage: node tools/vendor-lock.js make | check [DIR] | fetch [DIR]');
