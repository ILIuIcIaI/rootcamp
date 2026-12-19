'use strict';
// Builds the bash scripts that prepare tasks (setup) and verify them (checks).
// Everything runs as root inside the app's Linux and travels over the agent
// connection (see Vm.runAsRoot). Checks look at the RESULT (files,
// permissions, processes, users, packages, the shell's current directory, an
// answer) and never at which command was typed - any correct way counts.
//
// Each snippet runs in its own bash with checklib.bash and the module's
// shared "functions" loaded.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const LIB = fs.readFileSync(path.join(__dirname, '..', 'linux', 'checklib.bash'), 'utf8').replace(/\r\n/g, '\n');

function b64(s) {
  return Buffer.from(String(s === undefined || s === null ? '' : s), 'utf8').toString('base64');
}

function tag() {
  return '__LL_' + crypto.randomBytes(8).toString('hex') + '__';
}

function heredoc(target, content) {
  const t = tag();
  return `cat > ${target} <<'${t}'\n${String(content).replace(/\r\n/g, '\n')}\n${t}\n`;
}

// export LL_X=... lines; values are base64 encoded so that any text is safe.
function envBlock(vars) {
  return Object.entries(vars)
    .map(([k, v]) => `export ${k}="$(printf '%s' '${b64(v)}' | base64 -d)"`)
    .join('\n') + '\n';
}

function preamble(vars, functions = '') {
  return 'umask 022\n' +
    '__T=$(mktemp -d /tmp/.rootcamp.XXXXXX)\n' +
    'chmod 700 "$__T"\n' +
    'trap \'rm -rf "$__T"\' EXIT\n' +
    heredoc('"$__T/lib"', LIB) +
    heredoc('"$__T/fn"', functions || '') +
    envBlock(vars);
}

// bash command that runs the snippet in the file $__T/<name>
function snippet(name) {
  return `bash -c 'source "$1/lib"; source "$1/fn"; source "$1/$2"' _ "$__T" ${name}`;
}

// Remembers when the task (LL_TASK) was set up, for changed_since_task. Runs
// after the setup snippets, so their own files count as older.
const MARK_TASK = `bash -c 'source "$1/lib"; __ll_task_started' _ "$__T" >/dev/null 2>&1\n`;

// A script that runs one or more setup snippets in order and reports
//   __LLSETUP <index> <exit status> <base64 output>
function buildSetupScript(vars, snippets, { timeout = 600, functions = '' } = {}) {
  let s = preamble(vars, functions);
  snippets.forEach((code, i) => {
    s += heredoc(`"$__T/s${i}"`, code);
    s += `timeout ${timeout} ${snippet(`s${i}`)} </dev/null >"$__T/s${i}.out" 2>&1\n`;
    s += `printf '__LLSETUP %s %s %s\\n' ${i} "$?" "$(tail -c 4000 "$__T/s${i}.out" | base64 -w0)"\n`;
  });
  return s + MARK_TASK;
}

// A script that runs each check and reports
//   __LLRESULT <index> <1|0> <base64 output>
function buildCheckScript(vars, checks, { timeout = 20, functions = '' } = {}) {
  let s = preamble(vars, functions);
  checks.forEach((code, i) => {
    s += heredoc(`"$__T/c${i}"`, code);
    s += `if timeout ${timeout} ${snippet(`c${i}`)} </dev/null >"$__T/c${i}.out" 2>&1; then __r=1; else __r=0; fi\n`;
    s += `printf '__LLRESULT %s %s %s\\n' ${i} "$__r" "$(tail -c 2000 "$__T/c${i}.out" | base64 -w0)"\n`;
  });
  return s;
}

function decode(s) {
  try { return Buffer.from(s || '', 'base64').toString('utf8'); } catch (_) { return ''; }
}

function parseSetup(stdout) {
  const out = [];
  for (const line of stdout.split('\n')) {
    const m = /^__LLSETUP (\d+) (\d+) ?(.*)$/.exec(line.trim());
    if (m) out[Number(m[1])] = { status: Number(m[2]), output: decode(m[3]) };
  }
  return out;
}

function parseChecks(stdout, count) {
  const out = new Array(count).fill(null).map(() => ({ pass: false, output: '', missing: true }));
  for (const line of stdout.split('\n')) {
    const m = /^__LLRESULT (\d+) ([01]) ?(.*)$/.exec(line.trim());
    if (m && Number(m[1]) < count) out[Number(m[1])] = { pass: m[2] === '1', output: decode(m[3]), missing: false };
  }
  return out;
}

module.exports = { LIB, b64, heredoc, envBlock, preamble, snippet, MARK_TASK, buildSetupScript, buildCheckScript, parseSetup, parseChecks };
