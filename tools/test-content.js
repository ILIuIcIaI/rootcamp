#!/usr/bin/env node
'use strict';
// Tests the course content in a real Linux: a test copy of the Rootcamp
// virtual machine (tools/testvm.js).
//
//   LL_TEST_VM=t1 node tools/test-content.js 02      module 02 in the test VM "t1"
//   node tools/test-content.js                       all modules (test VM "t1")
//   node tools/test-content.js 03-files.yaml         one module (file name or module id)
//   node tools/test-content.js files --lesson mkdir  one lesson
//   node tools/test-content.js files --task mkdir/create-dir
//   options: --mode jump,seq,app (default: all three)  --repeat N
//            --lang de|en  --verbose
//
// For every task it verifies, in the real system:
//   initial   after the setups (and doing nothing) the task is NOT complete
//             and no feedback entry matches
//   pass[i]   after each passing test solution the task IS complete
//   fail[i]   after each wrong attempt the task is NOT complete, and the
//             expected feedback entry is the first one that matches
// Modes:
//   jump  every case on its own: lesson setup and task setup, then the case
//         (as when the learner opens a task from the overview)
//   seq   the tasks of a lesson one after another, each solved with its first
//         passing solution. Only the first task gets the lesson setup, as in
//         the app when the previous task was completed. Runs in the other
//         language, so setups that use $LL_LANG are tried in both.
//   app   like seq, but in every task the learner first makes all the mistakes
//         of its fail tests, then tries the first passing solution. If that
//         does not complete the task in the mess, the learner uses "Reset
//         task" (lesson and task setup run again) and solves it then - that
//         must always work. The next task's setup must cope with what is left
//         over. A fail test that completes the task together with the
//         mistakes before it is a warning (!).
//   --repeat N  runs everything N times, with new random values in the setups.
//
// Test cases (tests.pass / tests.fail entries) may contain:
//   run:        bash code run as the learner (login environment, starts in ~)
//   cwd:        directory to start the run in instead of ~
//   user:       run as this user instead (in a login shell, starts in that
//               user's home): user: root stands for a root shell (sudo -i)
//   interactive: true runs bash -i, which loads ~/.bashrc first and expands
//               aliases, like the learner's terminal (default: a script)
//   answer:     text typed into the answer field ({home} and {user} are replaced)
//   answer_cmd: bash code run as root after the run; its output is the answer
//               ({home} and {user} are replaced here, too)
//   exit:       pretend the learner's last command ended with this status
//   last_cmd:   pretend this was the learner's last command line
//   steps:      list of the above, run one after another (checks after each)
//   feedback:   index of the task's feedback entry that must be the first one
//               to match at the end of this case (for typical mistakes), or
//               "none" in a fail test: no feedback entry may match
//   before:     bash code run as root BEFORE the setups, to test that they cope
//               with leftovers (stray files, links, a changed tree ...). Only
//               in jump mode; app mode skips such cases. {home} and {user}
//               are replaced here, too.
//
// Feedback entries (task.feedback[].when) must never match right after the
// setups, before the learner did anything.
//
// Test VMs live in _dev/testvm/<name>. They share the read-only layers of the
// developer's own setup in _dev/data/vm (made by tools/dev-setup.js) and get
// a fresh disk for every run, so each run
// starts from the state right after the setup. Several test VMs can run at the
// same time; runs on the same test VM wait for each other (lock file).
// LL_TEST_VM_KEEP=1 keeps the disk of the previous run.

const fs = require('fs');
const path = require('path');
const { loadCourse } = require('../src/main/content');
const C = require('../src/main/checker');

const ROOT = path.join(__dirname, '..');
const VM_NAME = (process.env.LL_TEST_VM || 't1').replace(/[^A-Za-z0-9_-]/g, '') || 't1';
const USER = process.env.LL_TEST_USER || 'learner';
const HOME = `/home/${USER}`;
const LOCK = path.join(ROOT, '_dev', `test-vm-${VM_NAME}.lock`);

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(name);
  if (i === -1) return def;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
const flag = (name) => {
  const i = args.indexOf(name);
  if (i === -1) return false;
  args.splice(i, 1);
  return true;
};
const MODES = new Set(String(opt('--mode', 'jump,seq,app')).split(',').map((m) => m.trim()).filter(Boolean)
  .flatMap((m) => (m === 'both' ? ['jump', 'seq'] : m === 'all' ? ['jump', 'seq', 'app'] : [m])));
const REPEAT = Math.max(1, parseInt(opt('--repeat', '1'), 10) || 1);
const ONLY_LESSON = opt('--lesson', null);
const ONLY_TASK = opt('--task', null);
const VERBOSE = flag('--verbose');
const LANG = opt('--lang', 'de') === 'en' ? 'en' : 'de';
const OTHER_LANG = LANG === 'en' ? 'de' : 'en';
const FILTERS = args;
for (const m of MODES) {
  if (!['jump', 'seq', 'app'].includes(m)) { console.log(`unknown mode "${m}" (jump, seq, app)`); process.exit(2); }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function acquireLock() {
  fs.mkdirSync(path.dirname(LOCK), { recursive: true });
  let warned = false;
  let phantom = 0;
  for (;;) {
    try {
      const fd = fs.openSync(LOCK, 'wx');
      fs.writeSync(fd, JSON.stringify({ pid: process.pid, time: Date.now() }));
      fs.closeSync(fd);
      return;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      // "exists" although there is no such file (seen through a junction):
      // never spin, give up with a clear message
      if (!fs.existsSync(LOCK)) {
        if (++phantom > 20) throw new Error(`cannot create the lock file ${LOCK} (EEXIST without a file)`);
        await sleep(100);
        continue;
      }
      phantom = 0;
      let stale = false;
      try {
        const info = JSON.parse(fs.readFileSync(LOCK, 'utf8'));
        if (Date.now() - info.time > 120 * 60 * 1000) stale = true;
        else { try { process.kill(info.pid, 0); } catch (_) { stale = true; } }
      } catch (_) { stale = true; }
      if (stale) { try { fs.unlinkSync(LOCK); } catch (_) { /* ignore */ } await sleep(100); continue; }
      if (!warned) { console.log(`waiting for another test run on the test VM "${VM_NAME}" to finish ...`); warned = true; }
      await sleep(1500);
    }
  }
}
function releaseLock() { try { fs.unlinkSync(LOCK); } catch (_) { /* ignore */ } }

function fill(s) { return String(s).replace(/\{home\}/g, HOME).replace(/\{user\}/g, USER); }

function lastLine(code) {
  const lines = String(code || '').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  return lines.length ? lines[lines.length - 1] : '';
}

// One script: (before,) setups, the task's start mark, then for each step the
// learner's run and all checks.
let caseLang = LANG;
function buildCaseScript(setups, steps, checks, { functions = '', task = '', mark = true, before = '' } = {}) {
  let s = C.preamble({ LL_USER: USER, LL_HOME: HOME, LL_LANG: caseLang, LL_TASK: task }, functions);
  if (before) {
    s += C.heredoc('"$__T/b"', fill(before));
    s += `timeout 300 ${C.snippet('b')} </dev/null >"$__T/b.out" 2>&1\n`;
    s += `printf '__LLBEFORE %s %s\\n' "$?" "$(tail -c 3000 "$__T/b.out" | base64 -w0)"\n`;
  }
  setups.forEach((code, i) => {
    s += C.heredoc(`"$__T/s${i}"`, code);
    s += `timeout 600 ${C.snippet(`s${i}`)} </dev/null >"$__T/s${i}.out" 2>&1\n`;
    s += `printf '__LLSETUP %s %s %s\\n' ${i} "$?" "$(tail -c 3000 "$__T/s${i}.out" | base64 -w0)"\n`;
  });
  if (mark) s += C.MARK_TASK;   // the app does this whenever a task is set up
  steps.forEach((st, k) => {
    const who = st.user ? String(st.user) : USER;
    if (!/^[a-z_][a-z0-9_-]{0,31}$/.test(who)) throw new Error(`step user "${who}" is not a user name`);
    s += `__R=$(mktemp -d /tmp/.rootcamp-run.XXXXXX); chown '${who}:' "$__R"; chmod 700 "$__R"\n`;
    const start = st.cwd ? fill(st.cwd) : '~';
    // at the end: exit status, directory and ids of this shell, and its state
    // (variables, aliases, functions) where the shell integration of the
    // learner's terminal writes it before every prompt
    const run = `trap '__ll_s=$?; printf "%s\\n%s\\n%s\\n%s\\n" "$__ll_s" "$PWD" "$EUID" "$$" > "${'$'}{__LL_STATE}"; ` +
      `( umask 077; { declare -p; alias -p; declare -F; } > "/run/rootcamp/shells/$EUID.$$" ) 2>/dev/null' EXIT\n` +
      `cd ${start === '~' ? '~' : `'${start}'`} || exit 99\n${fill(st.run || '')}\n`;
    s += C.heredoc('"$__R/run.sh"', run);
    s += `chown '${who}:' "$__R/run.sh"\n`;
    // -w LANG: the learner's terminal has the system's language settings.
    // bash -i without a terminal complains about job control: not shown.
    const bash = st.interactive ? 'bash -i' : 'bash';
    // (output into a file, never a pipe: a job left in the background would
    // keep a pipe open)
    s += `timeout 300 runuser -l '${who}' -w LANG -c "__LL_STATE=$__R/state ${bash} $__R/run.sh" </dev/null >"$__R/out" 2>&1\n`;
    if (st.interactive) {
      s += `grep -v -e '^bash: cannot set terminal process group' -e '^bash: no job control in this shell' "$__R/out" >"$__R/out2"; mv -f "$__R/out2" "$__R/out"\n`;
    }
    s += `__st=$(sed -n 1p "$__R/state" 2>/dev/null); __cwd=$(sed -n 2p "$__R/state" 2>/dev/null)\n`;
    s += `export LL_SHELL_UID="$(sed -n 3p "$__R/state" 2>/dev/null)" LL_SHELL_PID="$(sed -n 4p "$__R/state" 2>/dev/null)" LL_SHELL_USER='${who}'\n`;
    s += `printf '__LLRUN ${k} %s %s %s\\n' "\${__st:-none}" "$(printf '%s' "$__cwd" | base64 -w0)" "$(tail -c 3000 "$__R/out" | base64 -w0)"\n`;
    const exitVal = st.exit !== undefined ? String(st.exit) : null;
    s += `export LL_CWD="$__cwd"\n`;
    s += exitVal !== null ? `export LL_LAST_EXIT='${exitVal}'\n` : 'export LL_LAST_EXIT="$__st"\n';
    s += C.envBlock({ LL_LAST_CMD: st.last_cmd !== undefined ? fill(st.last_cmd) : lastLine(fill(st.run || '')) });
    if (st.answer_cmd !== undefined) {
      s += C.heredoc('"$__T/ans"', fill(st.answer_cmd));
      s += `export LL_ANSWER="$(${C.snippet('ans')} 2>/dev/null)"\n`;
    } else {
      s += C.envBlock({ LL_ANSWER: st.answer !== undefined ? fill(String(st.answer)) : '' });
    }
    s += `printf '__LLANSWER ${k} %s\\n' "$(printf '%s' "$LL_ANSWER" | base64 -w0)"\n`;
    checks.forEach((code, i) => {
      s += C.heredoc(`"$__T/c${i}"`, code);
      s += `if timeout 20 ${C.snippet(`c${i}`)} </dev/null >"$__T/c${i}.out" 2>&1; then __r=1; else __r=0; fi\n`;
      s += `printf '__LLRESULT ${k} ${i} %s %s\\n' "$__r" "$(tail -c 1500 "$__T/c${i}.out" | base64 -w0)"\n`;
    });
    s += 'rm -rf "$__R"\n';
  });
  return s;
}

function parseCase(stdout, nSteps, nObj) {
  const setups = [];
  const runs = [];
  const answers = [];
  let before = null;
  const results = Array.from({ length: nSteps }, () => Array.from({ length: nObj }, () => null));
  for (const line of stdout.split('\n')) {
    let m;
    if ((m = /^__LLBEFORE (\d+) ?(.*)$/.exec(line.trim()))) before = { status: +m[1], out: dec(m[2]) };
    else if ((m = /^__LLSETUP (\d+) (\d+) ?(.*)$/.exec(line.trim()))) setups[+m[1]] = { status: +m[2], out: dec(m[3]) };
    else if ((m = /^__LLRUN (\d+) (\S+) (\S*) ?(.*)$/.exec(line.trim()))) runs[+m[1]] = { status: m[2], cwd: dec(m[3]), out: dec(m[4]) };
    else if ((m = /^__LLANSWER (\d+) ?(.*)$/.exec(line.trim()))) answers[+m[1]] = dec(m[2]);
    else if ((m = /^__LLRESULT (\d+) (\d+) ([01]) ?(.*)$/.exec(line.trim()))) results[+m[1]][+m[2]] = { pass: m[3] === '1', out: dec(m[4]) };
  }
  return { before, setups, runs, answers, results };
}
function dec(s) { try { return Buffer.from(s || '', 'base64').toString('utf8'); } catch (_) { return ''; } }

// Final state of the objectives after all steps (sticky/answer objectives
// stay done once they passed in any step).
function finalState(objectives, results) {
  return objectives.map((o, i) => {
    const sticky = o.sticky || o.answer;
    if (sticky) return results.some((r) => r[i] && r[i].pass);
    const last = results[results.length - 1][i];
    return !!(last && last.pass);
  });
}

function caseSteps(tc) {
  if (Array.isArray(tc.steps)) return tc.steps;
  return [tc];
}

let vm;

// A test copy of the virtual machine (see the comment at the top).
async function openTestVm() {
  const { testVm, stopPersistent } = require('./testvm');
  const v = testVm(VM_NAME, (m) => console.log('[vm] ' + m));
  await stopPersistent(v);   // a machine of this name left running by tools/vm.js
  if (!process.env.LL_TEST_VM_KEEP || !fs.existsSync(v.file('disk.qcow2'))) await v.resetDisk();
  const t0 = Date.now();
  await v.start();
  console.log(`test VM "${VM_NAME}" is up after ${((Date.now() - t0) / 1000).toFixed(1)}s (${v.accel})`);
  // tests cannot type a password: in the test VM the learner may use sudo
  // without one (the disk is thrown away after the run)
  await v.runAsRoot(`printf '%s ALL=(ALL) NOPASSWD:ALL\\n' '${USER}' > /etc/sudoers.d/90-rootcamp-test && chmod 440 /etc/sudoers.d/90-rootcamp-test && visudo -cq`);
  return v;
}

// ctx: { functions, task, mark, before }
async function runCase(setups, tc, objectives, feedback = [], ctx = {}) {
  const steps = caseSteps(tc);
  const checks = objectives.map((o) => o.check).concat(feedback.map((f) => f.when));
  const script = buildCaseScript(setups, steps, checks, ctx);
  const r = await vm.runAsRoot(script, { timeout: 900000 });
  const parsed = parseCase(r.stdout, steps.length, checks.length);
  parsed.raw = r;
  const rows = parsed.results.map((row) => row.map((x) => x || { pass: false }));
  parsed.state = finalState(objectives, rows.map((row) => row.slice(0, objectives.length)));
  // feedback entries that match after the last step
  const last = rows[rows.length - 1] || [];
  parsed.feedback = feedback.map((_, i) => !!(last[objectives.length + i] && last[objectives.length + i].pass));
  parsed.results = rows.map((row) => row.slice(0, objectives.length));
  parsed.beforeFailed = !!ctx.before && (!parsed.before || parsed.before.status !== 0);
  parsed.setupFailed = parsed.beforeFailed || parsed.setups.some((x) => x && x.status !== 0) || parsed.setups.length < setups.length;
  return parsed;
}

function indent(s, n = 6) {
  const pad = ' '.repeat(n);
  return String(s).trimEnd().split('\n').slice(-25).map((l) => pad + l).join('\n');
}

function describe(p, objectives, verbose) {
  const lines = [];
  if (p.before && (p.before.status !== 0 || verbose)) lines.push(`    before exit ${p.before.status}${p.before.out.trim() ? ':\n' + indent(p.before.out) : ''}`);
  p.setups.forEach((s, i) => {
    if (s && (s.status !== 0 || verbose)) lines.push(`    setup[${i}] exit ${s.status}${s.out.trim() ? ':\n' + indent(s.out) : ''}`);
  });
  p.runs.forEach((r, k) => {
    if (r && (verbose || r.status === 'none' || r.out.trim())) {
      lines.push(`    run[${k}] exit ${r.status} cwd ${r.cwd}${r.out.trim() ? ':\n' + indent(r.out) : ''}`);
    }
    if (p.answers[k]) lines.push(`    answer[${k}] = ${JSON.stringify(p.answers[k])}`);
  });
  p.state.forEach((ok, i) => {
    const last = p.results[p.results.length - 1][i];
    lines.push(`    objective ${i} ${ok ? 'met    ' : 'NOT met'}: ${objectives[i].text.en}` +
      (last && last.out.trim() && (!ok || verbose) ? '\n' + indent(last.out, 8) : ''));
  });
  (p.feedback || []).forEach((m, i) => { if (m) lines.push(`    feedback ${i} matches`); });
  return lines.join('\n');
}

const firstFeedback = (p) => p.feedback.indexOf(true);
const fbName = (i) => (i < 0 ? 'none' : `feedback[${i}]`);

let failures = 0;
let warnings = 0;
let cases = 0;

// jump mode: every case of one task on its own
async function testTask(m, les, t) {
  const key = `${les.id}/${t.id}`;
  const ctx = { functions: m.functions || '', task: `${m.id}/${les.id}/${t.id}`, mark: true };
  const setups = [...(les.setup ? [les.setup] : []), ...(t.setup ? [t.setup] : [])];
  const fb = t.feedback || [];
  const report = [];
  let ok = true;
  if (t.objectives.filter((o) => o.answer).length > 1) { ok = false; report.push('  ✗ more than one answer objective (only one answer field exists)'); }

  cases++;
  const init = await runCase(setups, { run: '' }, t.objectives, fb, ctx);
  if (init.setupFailed) { ok = false; report.push('  ✗ initial: a setup failed\n' + describe(init, t.objectives, true)); }
  else if (init.state.every(Boolean)) { ok = false; report.push('  ✗ initial: task is already complete before doing anything\n' + describe(init, t.objectives, VERBOSE)); }
  else if (init.feedback.some(Boolean)) { ok = false; report.push(`  ✗ initial: ${fbName(firstFeedback(init))} matches before the learner did anything\n` + describe(init, t.objectives, VERBOSE)); }
  else if (VERBOSE) report.push('  ✓ initial\n' + describe(init, t.objectives, true));

  for (const [i, tc] of (t.tests.pass || []).entries()) {
    cases++;
    const p = await runCase(setups, tc, t.objectives, fb, { ...ctx, before: tc.before });
    if (p.setupFailed) { ok = false; report.push(`  ✗ pass[${i}]: ${p.beforeFailed ? 'its before script' : 'a setup'} failed\n` + describe(p, t.objectives, true)); }
    else if (!p.state.every(Boolean)) { ok = false; report.push(`  ✗ pass[${i}] did not complete the task\n` + describe(p, t.objectives, true)); }
    else if (VERBOSE) report.push(`  ✓ pass[${i}]\n` + describe(p, t.objectives, true));
  }
  for (const [i, tc] of (t.tests.fail || []).entries()) {
    cases++;
    const p = await runCase(setups, tc, t.objectives, fb, { ...ctx, before: tc.before });
    const got = firstFeedback(p);
    if (p.setupFailed) { ok = false; report.push(`  ✗ fail[${i}]: ${p.beforeFailed ? 'its before script' : 'a setup'} failed\n` + describe(p, t.objectives, true)); }
    else if (p.state.every(Boolean)) { ok = false; report.push(`  ✗ fail[${i}] wrongly completed the task\n` + describe(p, t.objectives, true)); }
    else if (tc.feedback === 'none' && got >= 0) {
      ok = false;
      report.push(`  ✗ fail[${i}]: expected no feedback, got ${fbName(got)}\n` + describe(p, t.objectives, true));
    } else if (Number.isInteger(tc.feedback) && got !== tc.feedback) {
      ok = false;
      report.push(`  ✗ fail[${i}]: expected feedback[${tc.feedback}] to be shown, got ${fbName(got)}\n` + describe(p, t.objectives, true));
    } else if (VERBOSE) report.push(`  ✓ fail[${i}]\n` + describe(p, t.objectives, true));
  }
  if (!ok) failures++;
  console.log(`${ok ? '✓' : '✗'} ${key}  (${1 + (t.tests.pass || []).length + (t.tests.fail || []).length} cases)`);
  if (report.length) console.log(report.join('\n'));
}

// seq and app modes: the tasks of a lesson one after another, in one system
async function testSequence(m, les, withMistakes) {
  const label = withMistakes ? 'app' : 'seq';
  const report = [];
  let ok = true;
  let prevDone = false;
  caseLang = withMistakes ? LANG : OTHER_LANG;
  for (const [ti, t] of les.tasks.entries()) {
    const ctx = { functions: m.functions || '', task: `${m.id}/${les.id}/${t.id}`, mark: false };
    const fb = t.feedback || [];
    // as in the app: the lesson setup runs unless the previous task was completed
    const setups = [...((ti === 0 || !prevDone) && les.setup ? [les.setup] : []), ...(t.setup ? [t.setup] : [])];
    cases++;
    const init = await runCase(setups, { run: '' }, t.objectives, fb, { ...ctx, mark: true });
    const after = ti === 0 ? '' : withMistakes ? ' after the earlier tasks (with mistakes)' : ' after the earlier tasks';
    if (init.setupFailed) {
      ok = false;
      report.push(`  ✗ ${label}: a setup of task ${t.id} failed${after}\n` + describe(init, t.objectives, true));
      break;
    }
    if (init.state.every(Boolean)) { ok = false; report.push(`  ✗ ${label}: task ${t.id} is already complete${after}, before doing anything\n` + describe(init, t.objectives, VERBOSE)); }
    else if (init.feedback.some(Boolean)) { ok = false; report.push(`  ✗ ${label}: task ${t.id}: ${fbName(firstFeedback(init))} matches${after}, before the learner did anything\n` + describe(init, t.objectives, VERBOSE)); }
    let done = false;
    if (withMistakes) {
      for (const [i, tc] of (t.tests.fail || []).entries()) {
        if (tc.before) continue;   // needs its own preparation (jump mode only)
        cases++;
        const p = await runCase([], tc, t.objectives, fb, ctx);
        if (p.state.every(Boolean)) {
          warnings++;
          report.push(`  ! ${label}: task ${t.id}: fail[${i}] completed the task together with the mistakes before it`);
          done = true;
          break;
        }
      }
    }
    if (!done) {
      cases++;
      const p = await runCase([], t.tests.pass[0], t.objectives, fb, ctx);
      done = p.state.every(Boolean);
      if (!done && !withMistakes) {
        ok = false;
        report.push(`  ✗ ${label}: task ${t.id} failed when done after the previous tasks\n` + describe(p, t.objectives, true));
        break;
      }
      if (!done) {
        // the learner gives up on the mess: Task > Reset task runs the lesson
        // setup and the task setup again; after that the task must be solvable
        cases += 2;
        const resetSetups = [...(les.setup ? [les.setup] : []), ...(t.setup ? [t.setup] : [])];
        const r0 = await runCase(resetSetups, { run: '' }, t.objectives, fb, { ...ctx, mark: true });
        if (r0.setupFailed) {
          ok = false;
          report.push(`  ✗ ${label}: task ${t.id}: a setup failed on "Reset task" after the mistakes\n` + describe(r0, t.objectives, true));
          break;
        }
        if (r0.state.every(Boolean)) { ok = false; report.push(`  ✗ ${label}: task ${t.id} is already complete after "Reset task" (after the mistakes)\n` + describe(r0, t.objectives, VERBOSE)); }
        else if (r0.feedback.some(Boolean)) { ok = false; report.push(`  ✗ ${label}: task ${t.id}: ${fbName(firstFeedback(r0))} matches right after "Reset task" (after the mistakes)\n` + describe(r0, t.objectives, VERBOSE)); }
        const p2 = await runCase([], t.tests.pass[0], t.objectives, fb, ctx);
        if (!p2.state.every(Boolean)) {
          ok = false;
          report.push(`  ✗ ${label}: task ${t.id}: pass[0] does not complete the task after "Reset task" - the setups do not clean up the mistakes of the fail tests\n` + describe(p2, t.objectives, true));
          break;
        }
        if (VERBOSE) report.push(`  · ${label}: task ${t.id} needed "Reset task" after the mistakes`);
        done = true;
      }
    }
    prevDone = done;
  }
  caseLang = LANG;
  if (!ok) failures++;
  console.log(`${ok ? '✓' : '✗'} ${les.id} (${label}: ${les.tasks.length} tasks one after another)`);
  if (report.length) console.log(report.join('\n'));
}

async function main() {
  const { modules, errors } = loadCourse(path.join(ROOT, 'content'));
  if (errors.length) {
    console.log('CONTENT ERRORS:\n  ' + errors.join('\n  '));
  }
  let selected = modules;
  if (FILTERS.length) {
    selected = modules.filter((m) => FILTERS.some((f) => f === m.id || f === m.file || m.file.startsWith(f)));
    if (!selected.length) {
      console.log('No module matches ' + FILTERS.join(', ') + (errors.length ? ' (it may have content errors, see above)' : ''));
      process.exit(1);
    }
  }
  await acquireLock();
  const t0 = Date.now();
  try {
    vm = await openTestVm();
    await vm.ensure();
    for (let round = 1; round <= REPEAT; round++) {
      if (REPEAT > 1) console.log(`\n#### round ${round} of ${REPEAT}`);
      for (const m of selected) {
        console.log(`\n== ${m.file} (${m.id})`);
        for (const les of m.lessons) {
          if (ONLY_LESSON && les.id !== ONLY_LESSON) continue;
          if (MODES.has('jump')) {
            for (const t of les.tasks) {
              if (ONLY_TASK && `${les.id}/${t.id}` !== ONLY_TASK && t.id !== ONLY_TASK) continue;
              await testTask(m, les, t);
            }
          }
          if (ONLY_TASK) continue;
          if (MODES.has('seq')) await testSequence(m, les, false);
          if (MODES.has('app')) await testSequence(m, les, true);
        }
      }
    }
  } finally {
    // practice files moved aside by setups are not needed in the test system
    if (vm) await vm.runAsRoot('find /var/lib/rootcamp/trash -mindepth 1 -maxdepth 1 -exec rm -rf {} + 2>/dev/null; true').catch(() => {});
    if (vm) await vm.stop().catch(() => {});
    releaseLock();
  }
  const secs = Math.round((Date.now() - t0) / 1000);
  console.log(`\n${failures === 0 ? 'ALL GOOD' : failures + ' FAILURE(S)'} - ${cases} cases in ${secs}s` +
    (warnings ? ` - ${warnings} warning(s) (!)` : '') +
    (errors.length ? ` - ${errors.length} content error(s), see top` : ''));
  process.exit(failures === 0 && errors.length === 0 ? 0 : 1);
}

main().catch((e) => { releaseLock(); console.error(e); process.exit(1); });
