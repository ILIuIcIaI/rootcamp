#!/usr/bin/env node
'use strict';
// Checks the course files without running anything in Linux:
// structure (the same rules the app uses) plus the quality rules from
// docs/CONTENT-GUIDE.md that can be checked automatically.
//
//   node tools/validate-content.js            all modules
//   node tools/validate-content.js 03-files   only files starting with this

const path = require('path');
const fs = require('fs');
const YAML = require('yaml');
const { validateModule } = require('../src/main/content');

const dir = path.join(__dirname, '..', 'content');
const filter = process.argv[2];
const files = fs.readdirSync(dir).filter((f) => /\.ya?ml$/.test(f) && (!filter || f.startsWith(filter))).sort();

let errors = 0;
let warnings = 0;
let tasks = 0;
const err = (f, m) => { errors++; console.log(`ERROR   ${f}: ${m}`); };
const warn = (f, m) => { warnings++; console.log(`warning ${f}: ${m}`); };
// words of prose: code blocks and tables do not count
const words = (s) => String(s || '')
  .replace(/```[\s\S]*?```/g, ' ')
  .split('\n').filter((l) => !/^\s*\|/.test(l)).join(' ')
  .split(/\s+/).filter(Boolean).length;
const LIMIT = { de: 170, en: 150 };   // CONTENT-GUIDE rule 2.2 (plus some tolerance)
const moduleIds = new Set();

for (const f of files) {
  let mod;
  try {
    mod = YAML.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  } catch (e) {
    err(f, 'YAML: ' + e.message);
    continue;
  }
  for (const e of validateModule(mod, path.join(dir, f))) err(f, e.replace(/^[^:]+: /, ''));
  if (!mod || !Array.isArray(mod.lessons)) continue;
  if (moduleIds.has(mod.id)) err(f, 'duplicate module id ' + mod.id);
  moduleIds.add(mod.id);
  for (const les of mod.lessons) {
    const lp = `${les.id}`;
    for (const lang of ['de', 'en']) {
      const n = words(les.explain && les.explain[lang]);
      if (n > LIMIT[lang]) warn(f, `${lp}: explain.${lang} has ${n} words of prose (limit ~${LIMIT[lang]}; move background to "more")`);
    }
    for (const t of les.tasks || []) {
      tasks++;
      const tp = `${lp}/${t.id}`;
      const objs = t.objectives || [];
      if (objs.filter((o) => o.answer).length > 1) err(f, `${tp}: more than one answer objective`);
      const hints = t.hints || [];
      if (hints.length < 2) warn(f, `${tp}: only ${hints.length} hint(s) (2-4 recommended)`);
      if (hints.length > 4) warn(f, `${tp}: ${hints.length} hints (2-4 recommended)`);
      const pass = (t.tests && t.tests.pass) || [];
      const fail = (t.tests && t.tests.fail) || [];
      if (pass.length < 2) warn(f, `${tp}: only ${pass.length} passing test (2 different ways recommended)`);
      if (fail.length < 1) warn(f, `${tp}: no failing test`);
      for (const o of objs) {
        if (/last_cmd_matches/.test(o.check || '') && !o.sticky) {
          warn(f, `${tp}: last_cmd_matches without sticky: true (the objective would untick after the next command)`);
        }
        if (/\bpkill\s+-u\b|\bkillall\s+-u\b/.test(o.check || '')) err(f, `${tp}: checks must not kill processes`);
      }
      for (const code of [les.setup, t.setup]) {
        if (code && /\b(pkill|killall)\s+-u\s+"?\$LL_USER/.test(code)) err(f, `${tp}: setup kills all learner processes (also the shell)`);
        if (code && /rm\s+-rf?\s+"?\$LL_HOME"?\s*($|\n)/.test(code)) err(f, `${tp}: setup removes the whole home directory`);
      }
      for (const lang of ['de', 'en']) {
        if (t.goal && /\bfoo\b|\bbar\b/.test(t.goal[lang])) warn(f, `${tp}: goal uses foo/bar (use realistic names)`);
        const n = words(t.goal && t.goal[lang]);
        if (n > 75) warn(f, `${tp}: goal.${lang} has ${n} words (aim for under 60)`);
      }
      (t.feedback || []).forEach((fb, fi) => {
        if (!fail.some((tc) => tc && tc.feedback === fi)) warn(f, `${tp}: feedback[${fi}] has no fail test with "feedback: ${fi}"`);
      });
      if (t.solution && /^\s*\$ /m.test(t.solution.commands || '')) err(f, `${tp}: solution.commands must not contain a "$ " prompt`);
    }
  }
}

console.log(`\n${files.length} file(s), ${tasks} task(s): ${errors} error(s), ${warnings} warning(s)`);
process.exit(errors ? 1 : 0);
