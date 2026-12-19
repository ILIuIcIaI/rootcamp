#!/usr/bin/env node
'use strict';
// Developer tool: a test copy of the Rootcamp virtual machine that keeps
// running between commands (see tools/testvm.js).
//
//   node tools/vm.js NAME run 'command'    as the learner: bash login shell in ~;
//                                          prints the output and the exit status
//   node tools/vm.js NAME root 'script'    as root; with '-' the script comes from stdin
//   node tools/vm.js NAME term 'cmd' ...   what the learner sees in the app's terminal:
//                                          types each step + Enter and prints the screen
//                                          text plus the shell's reports (status | dir |
//                                          command | uid). Steps like ^C ^D ^Z ^S ^Q send
//                                          that key, <Esc> sends Escape, <raw>text sends
//                                          text without Enter.
//   node tools/vm.js NAME reset            throw away all changes (fresh disk)
//   node tools/vm.js NAME stop | status
//
// The machine starts with the first command (about 6 s with hardware
// acceleration, 30 s without) and shuts itself down after 30 minutes without
// commands.

const fs = require('fs');
const { testVm, readRun, openPersistent, stopPersistent } = require('./testvm');

const [name, cmd, ...rest] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shq = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";
const USER = process.env.LL_TEST_USER || 'learner';

function plain(s) {
  return s.replace(/\x1b\][^\x07]*\x07/g, '').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\x1b[()][A-Z0-9]/g, '')
    .replace(/\r+\n/g, '\n').replace(/[^\n]*\r(?!\n)/g, '');
}

async function main() {
  if (!name || !cmd) {
    console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(2, 22).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
    process.exit(2);
  }
  const vm = testVm(name, (m) => console.error('[vm] ' + m));
  if (cmd === 'stop') { await stopPersistent(vm); console.log('stopped'); return 0; }
  if (cmd === 'status') {
    const run = readRun(vm);
    const up = run && await vm.attach(run, 5000);
    console.log(up ? `running (${run.accel}, pid ${run.pid})` : 'not running');
    if (up) vm.detach();
    return 0;
  }
  if (cmd === 'reset') { await stopPersistent(vm); await vm.resetDisk(); console.log('fresh disk'); return 0; }

  await openPersistent(vm);
  let code = 0;
  try {
    if (cmd === 'run') {
      const r = await vm.runAsRoot(`cd /home/${USER} 2>/dev/null; runuser -l ${USER} -w LANG -c ${shq(rest.join(' '))}`, { timeout: 600000 });
      process.stdout.write(r.stdout);
      process.stderr.write(r.stderr);
      console.log(`[exit ${r.code}]`);
      code = r.code;
    } else if (cmd === 'root') {
      const script = rest[0] === '-' ? fs.readFileSync(0, 'utf8') : rest.join(' ');
      const r = await vm.runAsRoot(script, { timeout: 600000 });
      process.stdout.write(r.stdout);
      process.stderr.write(r.stderr);
      console.log(`[exit ${r.code}]`);
      code = r.code;
    } else if (cmd === 'term') {
      code = await term(vm, rest);
    } else {
      console.error('unknown command: ' + cmd);
      code = 2;
    }
  } finally {
    vm.detach();
  }
  return code;
}

async function term(vm, steps) {
  let out = '';
  let reports = [];
  const t = vm.spawnShell({ user: USER, cols: 120, rows: 40 });
  t.onData((d) => {
    out += d;
    const re = /\x1b\]6973;prompt;([^\x07]*)\x07/g;
    let m;
    while ((m = re.exec(d))) {
      const f = m[1].split(';');
      const b = (x) => Buffer.from(x || '', 'base64').toString('utf8');
      reports.push([f[0], b(f[1]), b(f[2]), f[3]].join(' | '));
    }
  });
  const waitReport = async (n, ms) => { const end = Date.now() + ms; while (Date.now() < end && reports.length < n) await sleep(50); };
  await waitReport(1, 20000);
  for (const step of steps) {
    const before = reports.length;
    let data = step + '\r';
    const ctl = step.match(/^\^([A-Z@\[\\\]^_])$/);
    if (ctl) data = String.fromCharCode(ctl[1].charCodeAt(0) - 64);
    else if (step === '<Esc>') data = '\x1b';
    else if (step.startsWith('<raw>')) data = step.slice(5);
    t.write(data);
    await waitReport(before + 1, 2500);
    await sleep(200);
  }
  await sleep(300);
  t.kill();
  console.log(plain(out).slice(-8000));
  console.log('REPORTS (status | dir | command | uid):\n' + reports.join('\n'));
  return 0;
}

main().then((c) => process.exit(c || 0), (e) => { console.error(e); process.exit(1); });
