'use strict';
// Test copies of the Rootcamp virtual machine, for developers and
// content authors: _dev/testvm/<name>. They share the read-only layers of the
// developer's own setup (_dev/data/vm, made by tools/dev-setup.js) and each
// has its own disk, so they can run side by side without disturbing each
// other.

const fs = require('fs');
const path = require('path');
const { Vm } = require('../src/main/vm');

const ROOT = path.join(__dirname, '..');

function testVm(name, log = () => {}) {
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(name || '')) throw new Error('invalid test VM name: ' + name);
  const source = process.env.LL_TEST_VM_SOURCE || path.join(ROOT, '_dev', 'data', 'vm');
  const dataDir = path.join(ROOT, '_dev', 'testvm', name);
  const dir = path.join(dataDir, 'vm');
  const srcConfig = JSON.parse(fs.readFileSync(path.join(source, 'vm.json'), 'utf8'));
  if (!srcConfig.setup) throw new Error(`the setup in ${source} is not finished`);
  let config = {};
  try { config = JSON.parse(fs.readFileSync(path.join(dir, 'vm.json'), 'utf8')); } catch (_) { /* new */ }
  if (config.created !== srcConfig.created) {
    // new or made from an older setup: start over from the current one
    fs.rmSync(dir, { recursive: true, force: true });
  }
  fs.mkdirSync(dir, { recursive: true });
  for (const f of ['base.qcow2', 'system.qcow2']) {
    if (fs.existsSync(path.join(dir, f))) continue;
    try { fs.linkSync(path.join(source, f), path.join(dir, f)); } catch (_) { fs.copyFileSync(path.join(source, f), path.join(dir, f)); }
  }
  if (!fs.existsSync(path.join(dir, 'vm.json'))) fs.copyFileSync(path.join(source, 'vm.json'), path.join(dir, 'vm.json'));
  return new Vm({ dataDir, qemuDir: path.join(ROOT, 'vendor', 'qemu'), log });
}

function readRun(vm) {
  try { return JSON.parse(fs.readFileSync(vm.file('run.json'), 'utf8')); } catch (_) { return null; }
}

function writeRun(vm) {
  const info = vm.runInfo();
  if (info) fs.writeFileSync(vm.file('run.json'), JSON.stringify(info));
  else fs.rmSync(vm.file('run.json'), { force: true });
}

// A test machine that keeps running between commands (shuts itself down
// after 30 minutes without a command).
async function openPersistent(vm) {
  const run = readRun(vm);
  if (run && await vm.attach(run)) {
    await vm.ensure();   // the helper files may have changed since the start
    return vm;
  }
  if (!fs.existsSync(vm.file('disk.qcow2'))) await vm.resetDisk();
  await vm.start({ detached: true });
  await vm.ensure();
  await vm.runAsRoot('mkdir -p /etc/rootcamp && echo 1800 > /etc/rootcamp/watchdog-seconds');
  writeRun(vm);
  return vm;
}

// Stop a persistent machine of this name, if one runs.
async function stopPersistent(vm) {
  const run = readRun(vm);
  if (run && await vm.attach(run, 8000)) await vm.stop();
  fs.rmSync(vm.file('run.json'), { force: true });
}

module.exports = { testVm, readRun, writeRun, openPersistent, stopPersistent, ROOT };
