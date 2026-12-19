#!/usr/bin/env node
'use strict';
// Packs dist/win-unpacked into the portable zip
// dist/Rootcamp-<version>-win-x64-portable.zip with one top folder.
// Uses the tar.exe (bsdtar) that comes with Windows 10 and 11, so nothing has
// to be downloaded.
//
// The zip must not tell anything about the computer it was built on: it
// refuses a program folder with user data or logs in it, gives every file the
// same time (SOURCE_DATE_EPOCH, or the time of the last commit) and packs with
// the time zone UTC (zip files store local times).
//
//   npm run dist      (builds dist/win-unpacked first)

const fs = require('fs');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const { version } = require('../package.json');
const top = `Rootcamp-${version}`;
const zip = path.join(DIST, `${top}-win-x64-portable.zip`);
const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
const unpacked = path.join(DIST, 'win-unpacked');

function fail(msg) { console.error(msg); process.exit(1); }

if (!fs.existsSync(unpacked)) fail('dist/win-unpacked is missing: run electron-builder first (npm run dist).');

// the Linux that comes with the program must be there and intact
// (tools/fetch-debian.js), or the first start would need a download
const crypto = require('crypto');
const hash = (file, algo) => crypto.createHash(algo).update(fs.readFileSync(file)).digest('hex');
const debDir = path.join(unpacked, 'resources', 'debian');
let bundle = null;
try { bundle = JSON.parse(fs.readFileSync(path.join(debDir, 'bundle.json'), 'utf8')); } catch (_) { /* checked below */ }
if (!bundle || !bundle.image) fail('resources/debian/bundle.json is missing: run node tools/fetch-debian.js before npm run dist.');
if (hash(path.join(debDir, bundle.image.file), 'sha512') !== bundle.image.sha512) fail('resources/debian: the Debian image does not match bundle.json');
for (const [sub, list] of [['packages', bundle.packages], ['repo', bundle.repo || []]]) {
  for (const pk of list) {
    if (hash(path.join(debDir, sub, pk.file), 'sha256') !== pk.sha256) fail(`resources/debian: ${sub}/${pk.file} does not match bundle.json`);
  }
}
if (!fs.existsSync(path.join(unpacked, 'resources', 'qemu', 'qemu-system-x86_64.exe'))) fail('resources/qemu is missing: run npm run fetch-qemu first.');

// nothing that a run of the program or a developer leaves behind
const FORBIDDEN = /(^|[\\/])(data|_dev|\.claude|\.git)([\\/]|$)|\.(log|jsonl|dmp)$|(^|[\\/])\.env|builder-(debug|effective-config)\.ya?ml$/i;
const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    const rel = path.relative(unpacked, p);
    if (FORBIDDEN.test(rel)) fail(`refusing to pack: ${rel} does not belong into the release`);
    if (e.isSymbolicLink()) fail(`refusing to pack a link: ${rel}`);
    files.push(p);
    if (e.isDirectory()) walk(p);
  }
}(unpacked));

let epoch = Number(process.env.SOURCE_DATE_EPOCH);
if (!Number.isFinite(epoch) || epoch <= 0) {
  epoch = Number(execFileSync('git', ['log', '-1', '--format=%ct'], { cwd: ROOT, encoding: 'utf8' }).trim());
}
if (!Number.isFinite(epoch) || epoch <= 0) fail('no time for the files: set SOURCE_DATE_EPOCH');
const when = new Date(epoch * 1000);
for (const f of files.concat(unpacked)) fs.utimesSync(f, when, when);

fs.rmSync(zip, { force: true });
// the top folder in the zip gets the program's name and version (the tar of
// Windows cannot rename while packing, so the folder is renamed for a moment)
const staged = path.join(DIST, top);
fs.rmSync(staged, { recursive: true, force: true });
fs.renameSync(unpacked, staged);
let r;
try {
  // -a: zip, from the file name; TZ: zip stores local times, so pack in UTC
  r = spawnSync(tar, ['-a', '-c', '-f', zip, top], { cwd: DIST, stdio: 'inherit', env: { ...process.env, TZ: 'UTC0' } });
} finally {
  fs.renameSync(staged, unpacked);
}
if (r.status !== 0) process.exit(r.status || 1);
console.log(`${path.relative(ROOT, zip)}: ${(fs.statSync(zip).size / 1048576).toFixed(0)} MB, ${files.length} entries, files dated ${when.toISOString()}`);
