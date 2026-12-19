#!/usr/bin/env node
'use strict';
// Fetches the Linux that comes with Rootcamp into vendor/debian (the
// packaged program has it in resources\debian), so that the setup on the
// learner's computer needs no internet connection:
//
//   debian-13-genericcloud-amd64-<build>.qcow2
//       the official Debian 13 cloud image of one dated build from
//       cloud.debian.org, checked against Debian's SHA512SUMS
//   debian-13-genericcloud-amd64-<build>.json
//       Debian's description of that build (with the list of its packages)
//   packages/*.deb
//       the packages of src/linux/packages.list that the image lacks (or has
//       in an older version), with what they need. apt downloads them inside
//       a throwaway copy of the very same image, so they fit it exactly, and
//       checks them against Debian's signed package lists.
//   repo/*.deb
//       the packages of src/linux/repo.list with what they need on top of
//       that: the setup keeps them in a small apt repository inside Linux
//       (not installed), so lessons can install them without the internet
//   bundle.json   names, sizes and checksums for the app (src/main/vm.js)
//   SOURCES.txt   where the source code of every package is
//
// Every file is byte for byte what Debian publishes. The throwaway machine is
// deleted afterwards; nothing of this computer ends up in the bundle (the
// learner's Linux is made on the learner's computer, at the first start).
//
//   node tools/fetch-debian.js                  the newest build
//   node tools/fetch-debian.js 20261217-2695    a given build
//
// Needs vendor/qemu (node tools/fetch-qemu.js) and an internet connection.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Vm } = require('../src/main/vm');

const ROOT = path.join(__dirname, '..');
// vendor may be a link to another folder: write to the folder itself
fs.mkdirSync(path.join(ROOT, 'vendor'), { recursive: true });
const OUT = path.join(fs.realpathSync.native(path.join(ROOT, 'vendor')), 'debian');
const CACHE = path.join(ROOT, '_dev', 'debian-cache');   // the image, kept for the next run
const WORK = path.join(ROOT, '_dev', 'fetch-debian');    // the throwaway machine
const QEMU = path.join(ROOT, 'vendor', 'qemu');
const IMAGES = 'https://cloud.debian.org/images/cloud/trixie/';
const FLAVOR = 'debian-13-genericcloud-amd64';
const DEB_RE = /^[a-z0-9][a-z0-9.+-]*_[A-Za-z0-9.+~-]+_[a-z0-9]+\.deb$/;

const say = (...a) => console.log(...a);

async function bytes(url) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

async function downloadTo(url, file) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const total = Number(res.headers.get('content-length')) || 0;
  const out = fs.createWriteStream(file);
  let got = 0;
  let shown = -10;
  for await (const chunk of res.body) {
    got += chunk.length;
    if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
    const pct = total ? Math.floor((got * 100) / total) : 0;
    if (pct >= shown + 10) { shown = pct; process.stdout.write(` ${pct}%`); }
  }
  await new Promise((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())));
  process.stdout.write('\n');
}

function hashFile(file, algo) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash(algo);
    fs.createReadStream(file).on('data', (c) => h.update(c)).on('error', reject).on('end', () => resolve(h.digest('hex')));
  });
}

async function newestBuild() {
  const html = (await bytes(IMAGES)).toString('utf8');
  const builds = [...new Set([...html.matchAll(/href="(\d{8}-\d+)\/"/g)].map((m) => m[1]))].sort();
  if (!builds.length) throw new Error('no builds listed at ' + IMAGES);
  return builds[builds.length - 1];
}

function sourcesText({ build, dirUrl, image, info, sources }) {
  const lines = [
    'Debian GNU/Linux 13 (trixie) for Rootcamp',
    '',
    'Rootcamp comes with the Linux system it teaches: Debian GNU/Linux,',
    'free software made by the Debian project (https://www.debian.org). The',
    'files in this folder are passed on unchanged, exactly as Debian publishes',
    'them:',
    '',
    `  ${image}`,
    `      the official Debian cloud image, build ${build}, from`,
    `      ${dirUrl}`,
    '      (its SHA-512 checksum is in SHA512SUMS there and in bundle.json here)',
    `  ${info}`,
    '      Debian\'s description of this build, with the list of its packages',
    '  packages/',
    '      Debian packages that the setup adds to the image, from the Debian',
    '      archive (deb.debian.org)',
    '  repo/',
    '      Debian packages that the setup keeps in a small apt repository inside',
    '      Linux (not installed), from the Debian archive (deb.debian.org)',
    '',
    'Licenses: every package carries its own license. In the Linux of',
    'Rootcamp it is in /usr/share/doc/<package>/copyright.',
    '',
    'Source code: Debian keeps the complete source code of every package',
    'version it has published at snapshot.debian.org. These are the source',
    'packages of this Linux, each with its address:',
    '',
  ];
  for (const [name, version] of sources) {
    lines.push(`${name} ${version}`);
    lines.push(`  https://snapshot.debian.org/package/${encodeURIComponent(name)}/${encodeURIComponent(version)}/`);
  }
  return lines.join('\n') + '\n';
}

async function main() {
  if (!fs.existsSync(path.join(QEMU, 'qemu-system-x86_64.exe'))) throw new Error('vendor/qemu is missing: run node tools/fetch-qemu.js first');
  const arg = process.argv[2];
  if (arg && !/^\d{8}-\d+$/.test(arg)) throw new Error('usage: node tools/fetch-debian.js [BUILD, e.g. 20261217-2695]');
  const build = arg || await newestBuild();
  const dirUrl = `${IMAGES}${build}/`;
  const image = `${FLAVOR}-${build}.qcow2`;
  const info = `${FLAVOR}-${build}.json`;
  say(`Debian 13 cloud image, build ${build}`);

  // 1. the image, checked against Debian's checksums
  const sums = new Map((await bytes(dirUrl + 'SHA512SUMS')).toString('utf8').split('\n')
    .map((l) => l.trim().split(/\s+/)).filter((p) => p.length === 2 && /^[0-9a-f]{128}$/.test(p[0]))
    .map((p) => [p[1].replace(/^\*/, ''), p[0]]));
  const want = sums.get(image);
  if (!want) throw new Error(`${image} is not listed in ${dirUrl}SHA512SUMS`);
  fs.mkdirSync(CACHE, { recursive: true });
  const cached = path.join(CACHE, image);
  if (!fs.existsSync(cached) || await hashFile(cached, 'sha512') !== want) {
    say(`downloading ${dirUrl}${image}`);
    await downloadTo(dirUrl + image, cached + '.part');
    if (await hashFile(cached + '.part', 'sha512') !== want) throw new Error('checksum mismatch: ' + image);
    fs.renameSync(cached + '.part', cached);
  }
  say('image: SHA-512 as in Debian\'s SHA512SUMS');
  const infoBytes = await bytes(dirUrl + info);
  if (sums.has(info) && crypto.createHash('sha512').update(infoBytes).digest('hex') !== sums.get(info)) throw new Error('checksum mismatch: ' + info);
  // the description names the image's checksum, too
  const upload = (JSON.parse(infoBytes.toString('utf8')).items || []).find((it) => it.kind === 'Upload' && String(it.data && it.data.ref).endsWith('/' + image));
  const digest = upload && upload.metadata && upload.metadata.annotations && upload.metadata.annotations['cloud.debian.org/digest'];
  if (digest && digest.replace(/^sha512:/, '').replace(/=+$/, '') !== Buffer.from(want, 'hex').toString('base64').replace(/=+$/, '')) {
    throw new Error(`${info} names another checksum for the image`);
  }

  // 2. a throwaway copy of this very image: what it has, and apt downloads
  //    what packages.list adds
  const wanted = fs.readFileSync(path.join(ROOT, 'src', 'linux', 'packages.list'), 'utf8').split('\n')
    .map((l) => l.replace(/#.*/, '').trim()).filter(Boolean);
  if (!wanted.length || !wanted.every((p) => /^[a-z0-9][a-z0-9.+-]*$/.test(p))) throw new Error('src/linux/packages.list is empty or broken');
  const repoWanted = fs.readFileSync(path.join(ROOT, 'src', 'linux', 'repo.list'), 'utf8').split('\n')
    .map((l) => l.replace(/#.*/, '').trim()).filter(Boolean);
  if (!repoWanted.every((p) => /^[a-z0-9][a-z0-9.+-]*$/.test(p))) throw new Error('src/linux/repo.list is broken');
  fs.rmSync(WORK, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  fs.mkdirSync(path.join(WORK, 'vm'), { recursive: true });
  fs.copyFileSync(cached, path.join(WORK, 'vm', 'base.qcow2'));
  const vm = new Vm({ dataDir: WORK, qemuDir: QEMU, log: (m) => say('  [vm] ' + m) });
  const debs = [];
  const repo = [];
  const sources = new Map();
  try {
    say('starting a throwaway copy of the image ...');
    await vm.firstBoot();
    const run = async (script, timeout = 600000) => {
      const r = await vm.runAsRoot(script, { timeout });
      if (r.code !== 0) throw new Error(`failed in Linux (exit ${r.code}): ${(r.stdout + r.stderr).slice(-2000)}`);
      return r.stdout;
    };
    await run('cloud-init status --wait >/dev/null 2>&1 || true; ' +
      'systemctl stop apt-daily.timer apt-daily-upgrade.timer apt-daily.service apt-daily-upgrade.service >/dev/null 2>&1 || true');
    const have = (await run("dpkg-query -W -f='${binary:Package}\\t${Version}\\t${source:Package}\\t${source:Version}\\n'"))
      .trim().split('\n').map((l) => l.split('\t'));
    for (const [, , s, v] of have) if (s && v) sources.set(`${s} ${v}`, [s, v]);
    say(`the image has ${have.length} packages; apt downloads what packages.list adds ...`);
    await run('set -e; export DEBIAN_FRONTEND=noninteractive; apt-get clean; ' +
      'apt-get -o DPkg::Lock::Timeout=600 update -q >/dev/null; ' +
      `apt-get -o DPkg::Lock::Timeout=600 install --download-only -y -q --no-install-recommends ${wanted.join(' ')} >/dev/null`, 1800000);
    // every .deb in a folder of the throwaway machine, copied out and checked
    const collect = async (folder, into) => {
      const list = (await run(`cd '${folder}' && for f in *.deb; do [ -e "$f" ] || continue; ` +
        'printf \'%s\\t%s\\t%s\\t%s\\t%s\\t%s\\n\' "$f" "$(dpkg-deb -f "$f" Package)" "$(dpkg-deb -f "$f" Version)" ' +
        '"$(dpkg-deb -f "$f" Architecture)" "$(dpkg-deb -f "$f" Source)" "$(sha256sum < "$f" | cut -d" " -f1)"; done')).trim();
      for (const line of list ? list.split('\n') : []) {
        const [name, pkg, version, arch, source, sha256] = line.split('\t');
        const file = `${pkg}_${String(version).replace(/^\d+:/, '')}_${arch}.deb`;
        if (!/^[A-Za-z0-9.+~%_-]+\.deb$/.test(name) || !DEB_RE.test(file) || !/^[0-9a-f]{64}$/.test(sha256)) throw new Error('unexpected package file: ' + line);
        const data = Buffer.from(await run(`base64 -w0 '${folder}/${name}'`), 'base64');
        if (crypto.createHash('sha256').update(data).digest('hex') !== sha256) throw new Error(`the copy of ${name} is damaged`);
        const m = /^(\S+)(?: \((\S+)\))?$/.exec(source || '');   // "name" or "name (version)"
        const d = { file, package: pkg, version, architecture: arch, source: m ? m[1] : pkg, sourceVersion: m && m[2] ? m[2] : version, size: data.length, sha256 };
        sources.set(`${d.source} ${d.sourceVersion}`, [d.source, d.sourceVersion]);
        into.push({ ...d, data });
        say(`  ${file} (${Math.round(data.length / 1024)} KB)`);
      }
    };
    await collect('/var/cache/apt/archives', debs);
    if (repoWanted.length) {
      // the learner's system (image plus packages.list), then what repo.list
      // needs on top of it; packages that are installed already (tree) are
      // fetched on their own
      say('apt downloads what repo.list needs on top of that ...');
      const names = repoWanted.join(' ');
      await run('set -e; export DEBIAN_FRONTEND=noninteractive; ' +
        `apt-get -o DPkg::Lock::Timeout=600 install -y -q --no-install-recommends ${wanted.join(' ')} >/dev/null; ` +
        'apt-get clean; rm -rf /tmp/repo; mkdir -p /tmp/repo; chown _apt /tmp/repo; ' +
        `apt-get -o DPkg::Lock::Timeout=600 install --download-only -y -q --no-install-recommends ${names} >/dev/null; ` +
        'cp /var/cache/apt/archives/*.deb /tmp/repo/ 2>/dev/null || true; cd /tmp/repo; ' +
        `for p in ${names}; do compgen -G "${'$'}{p}_*.deb" >/dev/null || apt-get download -q "$p" >/dev/null; done; ` +
        `for p in ${names}; do compgen -G "${'$'}{p}_*.deb" >/dev/null || { echo "no .deb for $p" >&2; exit 1; }; done`, 1800000);
      await collect('/tmp/repo', repo);
    }
  } finally {
    await vm.stop(60000).catch(() => {});
    fs.rmSync(WORK, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
  }
  debs.sort((a, b) => a.file.localeCompare(b.file));
  repo.sort((a, b) => a.file.localeCompare(b.file));

  // 3. vendor/debian, replaced as a whole
  const tmp = OUT + '.new';
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(path.join(tmp, 'packages'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'repo'), { recursive: true });
  fs.copyFileSync(cached, path.join(tmp, image));
  fs.writeFileSync(path.join(tmp, info), infoBytes);
  for (const d of debs) fs.writeFileSync(path.join(tmp, 'packages', d.file), d.data);
  for (const d of repo) fs.writeFileSync(path.join(tmp, 'repo', d.file), d.data);
  const bundle = {
    about: 'The Debian GNU/Linux that comes with Rootcamp, made by tools/fetch-debian.js. Every file is unchanged from Debian.',
    release: 'Debian GNU/Linux 13 (trixie)',
    build,
    image: { file: image, url: dirUrl + image, size: fs.statSync(cached).size, sha512: want },
    packages: debs.map(({ data, ...d }) => d),
    repo: repo.map(({ data, ...d }) => d),
  };
  fs.writeFileSync(path.join(tmp, 'bundle.json'), JSON.stringify(bundle, null, 2) + '\n');
  const sorted = [...sources.values()].sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
  fs.writeFileSync(path.join(tmp, 'SOURCES.txt'), sourcesText({ build, dirUrl, image, info, sources: sorted }));
  fs.rmSync(OUT + '.old', { recursive: true, force: true });
  if (fs.existsSync(OUT)) fs.renameSync(OUT, OUT + '.old');
  fs.renameSync(tmp, OUT);
  fs.rmSync(OUT + '.old', { recursive: true, force: true });
  const kb = (list) => Math.round(list.reduce((n, d) => n + d.size, 0) / 1024);
  say(`\nvendor/debian: ${image} (${Math.round(bundle.image.size / 1048576)} MB), ${debs.length} packages (${kb(debs)} KB), ` +
    `${repo.length} for the local repository (${kb(repo)} KB), ${sorted.length} source packages in SOURCES.txt`);
}

main().catch((err) => { console.error('\nERROR: ' + (err && err.stack || err)); process.exit(1); });
