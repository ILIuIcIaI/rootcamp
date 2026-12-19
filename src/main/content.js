'use strict';
// Loads the course from content/*.yaml and checks that every module has the
// shape the app expects. See docs/CONTENT-GUIDE.md for the format.

const fs = require('fs');
const path = require('path');
const YAML = require('yaml');

const LANGS = ['de', 'en'];
const ID = /^[a-z0-9][a-z0-9-]*$/;

function isText(v) {
  return v && typeof v === 'object' && LANGS.every((l) => typeof v[l] === 'string' && v[l].trim() !== '');
}

function validateModule(mod, file) {
  const errors = [];
  const where = (p) => `${path.basename(file)}: ${p}`;
  const need = (cond, p, msg) => { if (!cond) errors.push(`${where(p)}: ${msg}`); };

  need(mod && typeof mod === 'object', 'module', 'not a mapping');
  if (!mod || typeof mod !== 'object') return errors;
  need(typeof mod.id === 'string' && ID.test(mod.id), 'id', 'missing or invalid id');
  need(isText(mod.title), 'title', 'needs de and en');
  need(isText(mod.description), 'description', 'needs de and en');
  need(mod.functions === undefined || typeof mod.functions === 'string', 'functions', 'must be bash code (a string)');
  need(Array.isArray(mod.lessons) && mod.lessons.length > 0, 'lessons', 'needs at least one lesson');
  const lessonIds = new Set();
  (mod.lessons || []).forEach((les, li) => {
    const lp = `lessons[${li}]${les && les.id ? ' (' + les.id + ')' : ''}`;
    need(les && typeof les === 'object', lp, 'not a mapping');
    if (!les || typeof les !== 'object') return;
    need(typeof les.id === 'string' && ID.test(les.id), lp + '.id', 'missing or invalid');
    need(!lessonIds.has(les.id), lp + '.id', 'duplicate lesson id');
    lessonIds.add(les.id);
    need(isText(les.title), lp + '.title', 'needs de and en');
    need(isText(les.explain), lp + '.explain', 'needs de and en');
    need(les.setup === undefined || typeof les.setup === 'string', lp + '.setup', 'must be a string');
    if (les.more !== undefined) need(isText(les.more), lp + '.more', 'needs de and en');
    if (les.glossary !== undefined) {
      need(Array.isArray(les.glossary), lp + '.glossary', 'must be a list');
      (les.glossary || []).forEach((g, gi) => {
        need(g && typeof g.term === 'string' && g.term.trim() !== '' && typeof g.de === 'string' && typeof g.en === 'string',
          `${lp}.glossary[${gi}]`, 'needs term, de, en');
      });
    }
    if (les.reference !== undefined) {
      need(Array.isArray(les.reference), lp + '.reference', 'must be a list');
      (les.reference || []).forEach((r, ri) => {
        need(r && typeof r.cmd === 'string' && typeof r.de === 'string' && typeof r.en === 'string',
          `${lp}.reference[${ri}]`, 'needs cmd, de, en');
      });
    }
    need(Array.isArray(les.tasks) && les.tasks.length > 0, lp + '.tasks', 'needs at least one task');
    const taskIds = new Set();
    (les.tasks || []).forEach((t, ti) => {
      const tp = `${lp}.tasks[${ti}]${t && t.id ? ' (' + t.id + ')' : ''}`;
      need(t && typeof t === 'object', tp, 'not a mapping');
      if (!t || typeof t !== 'object') return;
      need(typeof t.id === 'string' && ID.test(t.id), tp + '.id', 'missing or invalid');
      need(!taskIds.has(t.id), tp + '.id', 'duplicate task id');
      taskIds.add(t.id);
      need(isText(t.goal), tp + '.goal', 'needs de and en');
      need(t.setup === undefined || typeof t.setup === 'string', tp + '.setup', 'must be a string');
      need(Array.isArray(t.objectives) && t.objectives.length > 0, tp + '.objectives', 'needs at least one');
      (t.objectives || []).forEach((o, oi) => {
        const op = `${tp}.objectives[${oi}]`;
        need(o && isText(o.text), op + '.text', 'needs de and en');
        need(o && typeof o.check === 'string' && o.check.trim() !== '', op + '.check', 'missing');
        need(o && (o.answer === undefined || typeof o.answer === 'boolean'), op + '.answer', 'must be true/false');
        need(o && (o.sticky === undefined || typeof o.sticky === 'boolean'), op + '.sticky', 'must be true/false');
      });
      need(Array.isArray(t.hints) && t.hints.length > 0, tp + '.hints', 'needs at least one hint');
      (t.hints || []).forEach((h, hi) => need(isText(h), `${tp}.hints[${hi}]`, 'needs de and en'));
      need(t.solution && typeof t.solution === 'object' && typeof t.solution.commands === 'string',
        tp + '.solution', 'needs solution.commands');
      if (t.solution && t.solution.note !== undefined) need(isText(t.solution.note), tp + '.solution.note', 'needs de and en');
      if (t.debrief !== undefined) need(isText(t.debrief), tp + '.debrief', 'needs de and en');
      need(t.review === undefined || typeof t.review === 'boolean', tp + '.review', 'must be true/false');
      if (t.feedback !== undefined) {
        need(Array.isArray(t.feedback), tp + '.feedback', 'must be a list');
        (t.feedback || []).forEach((f, fi) => {
          need(f && typeof f.when === 'string' && f.when.trim() !== '', `${tp}.feedback[${fi}].when`, 'missing');
          need(f && isText(f), `${tp}.feedback[${fi}]`, 'needs de and en');
        });
      }
      const nFeedback = Array.isArray(t.feedback) ? t.feedback.length : 0;
      for (const kind of ['pass', 'fail']) {
        ((t.tests && Array.isArray(t.tests[kind]) && t.tests[kind]) || []).forEach((tc, ci) => {
          if (tc && tc.feedback !== undefined) {
            need((Number.isInteger(tc.feedback) && tc.feedback >= 0 && tc.feedback < nFeedback) || (kind === 'fail' && tc.feedback === 'none'),
              `${tp}.tests.${kind}[${ci}].feedback`, 'must be the index of an entry in feedback (or "none" in a fail test)');
          }
          if (tc && tc.before !== undefined) need(typeof tc.before === 'string', `${tp}.tests.${kind}[${ci}].before`, 'must be bash code (a string)');
          // each step (or the case itself): user and interactive
          const steps = tc && Array.isArray(tc.steps) ? tc.steps.map((st, si) => [st, `.steps[${si}]`]) : [[tc, '']];
          for (const [st, where] of steps) {
            if (!st) continue;
            const at = `${tp}.tests.${kind}[${ci}]${where}`;
            if (st.user !== undefined) need(typeof st.user === 'string' && /^[a-z_][a-z0-9_-]{0,31}$/.test(st.user), at + '.user', 'must be a user name');
            if (st.interactive !== undefined) need(typeof st.interactive === 'boolean', at + '.interactive', 'must be true or false');
          }
        });
      }
      need(t.tests && Array.isArray(t.tests.pass) && t.tests.pass.length > 0, tp + '.tests.pass', 'needs at least one passing test');
      if (t.tests && t.tests.fail !== undefined) need(Array.isArray(t.tests.fail), tp + '.tests.fail', 'must be a list');
    });
  });
  return errors;
}

// Returns { modules, errors }. Modules are sorted by file name (01-..., 02-...).
function loadCourse(dir) {
  const modules = [];
  const errors = [];
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((f) => /\.ya?ml$/i.test(f)).sort();
  } catch (err) {
    return { modules, errors: [`cannot read ${dir}: ${err.message}`] };
  }
  const ids = new Set();
  for (const f of files) {
    const file = path.join(dir, f);
    let mod;
    try {
      mod = YAML.parse(fs.readFileSync(file, 'utf8'));
    } catch (err) {
      errors.push(`${f}: YAML error: ${err.message}`);
      continue;
    }
    const errs = validateModule(mod, file);
    if (mod && ids.has(mod.id)) errs.push(`${f}: duplicate module id ${mod.id}`);
    if (errs.length) { errors.push(...errs); continue; }
    ids.add(mod.id);
    mod.file = f;
    modules.push(mod);
  }
  return { modules, errors };
}

// Flat list of all tasks in course order with their keys.
function flatTasks(modules) {
  const list = [];
  for (const m of modules) {
    for (const l of m.lessons) {
      l.tasks.forEach((t, i) => {
        list.push({ key: `${m.id}/${l.id}/${t.id}`, module: m, lesson: l, task: t, index: i });
      });
    }
  }
  return list;
}

module.exports = { loadCourse, flatTasks, validateModule, LANGS };
