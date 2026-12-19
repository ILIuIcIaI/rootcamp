#!/usr/bin/env node
'use strict';
// Developer tool: sets up the developer's own Linux in _dev/data/vm the way
// the app does at its first start (from the Debian image and the packages in
// vendor/debian, see tools/fetch-debian.js), with the user "learner". The
// test VMs of tools/testvm.js are copies of it.
//
//   node tools/dev-setup.js          set up, if that is not done yet
//   node tools/dev-setup.js again    throw the old setup away and set up anew
//
// The password of "learner" goes to _dev/data/dev-password.txt (_dev is not
// in git).

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Vm } = require('../src/main/vm');

const ROOT = path.join(__dirname, '..');
const t0 = Date.now();
const say = (...a) => console.log(((Date.now() - t0) / 1000).toFixed(1).padStart(6) + 's', ...a);

async function main() {
  const arg = process.argv[2];
  if (arg && arg !== 'again') {
    console.error('usage: node tools/dev-setup.js [again]');
    process.exit(2);
  }
  const dataDir = path.join(ROOT, '_dev', 'data');
  const vm = new Vm({
    dataDir,
    qemuDir: path.join(ROOT, 'vendor', 'qemu'),
    bundleDir: path.join(ROOT, 'vendor', 'debian'),
    log: (m) => say('[vm]', m),
  });
  if (arg === 'again') {
    await vm.remove();
    // the image too: a new tools/fetch-debian.js may have brought a newer one
    // (test VMs keep their own links to the old files)
    fs.rmSync(vm.file('base.qcow2'), { force: true });
  }
  const st = vm.check();
  if (st.installed) {
    say(`already set up in ${path.relative(ROOT, vm.dir)} (node tools/dev-setup.js again starts over)`);
    return;
  }
  if (!st.bundled) say('vendor/debian is missing: the image is downloaded instead (node tools/fetch-debian.js brings it along)');
  const password = crypto.randomBytes(9).toString('base64url');
  const pwFile = path.join(dataDir, 'dev-password.txt');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(pwFile, password + '\n');
  await vm.install({ user: 'learner', password }, {
    onStage: (s) => say('stage:', s),
    onLog: (t) => { for (const l of t.split('\n')) if (/^==>|^E:|rror/.test(l)) say('  ', l.slice(0, 160)); },
  });
  say(`done: ${path.relative(ROOT, vm.dir)}; the password of "learner" is in ${path.relative(ROOT, pwFile)}`);
}

main().catch((err) => {
  console.error('ERROR', (err && err.message) || err);
  process.exit(1);
});
