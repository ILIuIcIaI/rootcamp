'use strict';
// The tutor: knows which task is open, prepares it (setup), checks it after
// every command and when an answer is entered, reveals hints and solutions,
// and records progress.

const { flatTasks } = require('./content');
const C = require('./checker');

const DAY = 24 * 60 * 60 * 1000;
const REVIEW_DAYS = [1, 3, 7, 21, 60, 120];   // next review after n unaided solutions
const REVIEW_MAX = 12;                         // tasks per review session
const FIRST_HINT_MS = 20000;                   // first hint: after one try or 20 s
const NEXT_HINT_MS = 10000;                    // further hints: reading time
const NUDGE_COMMANDS = 6;                      // stuck: commands without progress ...
const NUDGE_MS = 150000;                       // ... for at least this long

const unaided = (e) => !!e && !e.solution && !(e.hints > 0);
function dayOf(at) {
  const d = new Date(at);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}
function midnight(at, addDays = 0) {
  const d = new Date(at);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + addDays);
  return d.getTime();
}
// Mix tasks of different modules so that similar tasks do not follow each other.
function interleave(tasks) {
  const groups = new Map();
  for (const t of tasks) {
    if (!groups.has(t.module.id)) groups.set(t.module.id, []);
    groups.get(t.module.id).push(t);
  }
  const lists = [...groups.values()];
  const out = [];
  while (lists.some((l) => l.length)) for (const l of lists) if (l.length) out.push(l.shift());
  return out;
}

class Tutor {
  constructor({ linux, modules, store, send, lang, onDueChange }) {
    this.linux = linux;
    this.modules = modules;
    this.store = store;
    this.send = send;
    this.lang = lang;
    this.onDueChange = onDueChange || (() => {});
    this.review = null;           // { queue, pos, returnKey, solved, done, unaided } during a review session
    this.tasks = flatTasks(modules);
    this.index = 0;
    this.user = '';
    this.home = '';
    this.shell = { cwd: '', exit: '', cmd: '', uid: '', pid: '', user: '' };
    this.state = null;            // state of the open task
    this.checking = false;
    this.checkAgain = false;
    this.busy = false;            // setup running
    this.generation = 0;          // increases on every task switch
  }

  setUser(user, home) { this.user = user; this.home = home; }
  setLang(lang) { this.lang = lang; this.pushView(); }

  get progress() { return this.store.progress.data; }
  get current() { return this.tasks[this.index]; }

  keyAt(i) { return this.tasks[i] && this.tasks[i].key; }
  indexOf(key) { return this.tasks.findIndex((t) => t.key === key); }

  // ------------------------------------------------------------- texts --
  tx(obj) {
    if (!obj) return '';
    const s = obj[this.lang] || obj.en || '';
    return s.replace(/\{user\}/g, this.user || 'user').replace(/\{home\}/g, this.home || '/home/user');
  }

  // ---------------------------------------------------------- navigation --
  async start() {
    this.review = null;
    let i = this.indexOf(this.progress.current);
    if (i < 0) i = this.firstOpenIndex();
    await this.open(i);
    this.dueChanged();
  }

  firstOpenIndex() {
    const i = this.tasks.findIndex((t) => !this.progress.completed[t.key]);
    return i < 0 ? 0 : i;
  }

  async open(i, { reset = false } = {}) {
    if (i < 0 || i >= this.tasks.length) return;
    this.index = i;
    this.generation++;
    const gen = this.generation;
    const t = this.current;
    this.progress.current = t.key;
    this.store.progress.save();
    const done = !!this.progress.completed[t.key];
    if (reset && done) {
      // practising a solved task again is a new attempt: no hints shown yet
      this.progress.hints[t.key] = 0;
      delete this.progress.solution[t.key];
    }
    const now = Date.now();
    this.state = {
      key: t.key,
      results: t.task.objectives.map(() => false),
      outputs: t.task.objectives.map(() => ''),
      sticky: t.task.objectives.map(() => false),
      answer: this.progress.answers[t.key] || '',
      completedNow: false,
      practising: reset && done,
      setup: 'idle',
      setupError: '',
      feedback: -1,               // index of the matching feedback entry
      openedAt: now,
      commands: 0,                // commands run since the task was opened
      stuck: 0,                   // commands since the last objective was reached
      progressAt: now,
      lastHintAt: 0,
    };
    if (done && !reset) {
      this.state.results = this.state.results.map(() => true);
      this.pushView();
      return;
    }
    if (reset || !this.progress.setup[t.key]) {
      await this.runSetup(t, reset, gen);
      if (gen !== this.generation) return;
    }
    this.pushView();
    await this.check({ silent: true });
  }

  async runSetup(t, reset, gen) {
    const lesson = t.lesson;
    const prev = t.index > 0 ? this.tasks[this.indexOf(t.key) - 1] : null;
    const sequential = !reset && prev && this.progress.completed[prev.key] && this.progress.setup[prev.key];
    const snippets = [];
    if (!sequential && lesson.setup) snippets.push(lesson.setup);
    if (t.task.setup) snippets.push(t.task.setup);
    // clear remembered state of this task
    delete this.progress.answers[t.key];
    this.state.answer = '';
    const vars = { LL_USER: this.user, LL_HOME: this.home, LL_LANG: this.lang, LL_TASK: t.key };
    const opts = { timeout: 900000 };
    const functions = t.module.functions || '';
    if (!snippets.length) {
      // nothing to prepare; only remember when the task started (changed_since_task)
      try { await this.linux.runAsRoot(C.buildSetupScript(vars, [], { functions }), opts); } catch (_) { /* not needed to go on */ }
      if (gen !== this.generation) return;
      this.progress.setup[t.key] = true;
      this.store.progress.save();
      return;
    }
    this.state.setup = 'running';
    this.busy = true;
    this.pushView();
    let r;
    try {
      r = await this.linux.runAsRoot(C.buildSetupScript(vars, snippets, { functions }), opts);
    } catch (err) {
      r = { code: -1, stdout: '', stderr: String(err) };
    }
    this.busy = false;
    if (gen !== this.generation) return;
    const parsed = C.parseSetup(r.stdout);
    const failed = r.code !== 0 || parsed.length < snippets.length || parsed.some((p) => !p || p.status !== 0);
    if (failed) {
      this.state.setup = 'error';
      this.state.setupError = [r.stderr, ...parsed.filter(Boolean).map((p) => p.output)].join('\n').trim().slice(-1500);
    } else {
      this.state.setup = 'done';
      this.progress.setup[t.key] = true;
      this.store.progress.save();
    }
  }

  async next() {
    if (this.review) {
      if (this.review.pos < this.review.queue.length - 1) await this.openReview(this.review.pos + 1);
      else await this.endReview();
      return;
    }
    if (this.index < this.tasks.length - 1) await this.open(this.index + 1);
  }
  async prev() {
    if (this.review) {
      if (this.review.pos > 0) await this.openReview(this.review.pos - 1);
      return;
    }
    if (this.index > 0) await this.open(this.index - 1);
  }
  async openKey(key) {
    const i = this.indexOf(key);
    if (i < 0) return;
    this.review = null;           // jumping somewhere else ends a review session
    await this.open(i);
  }
  async resetTask() { await this.open(this.index, { reset: true }); }

  // ------------------------------------------------------------ reviews --
  historyOf(key) {
    const h = this.progress.history[key];
    if (h && h.length) return h;
    const c = this.progress.completed[key];
    return c ? [c] : [];
  }

  // '' (not solved), 'done' (solved) or 'sure' (solved without any help on two different days)
  mastery(key) {
    const h = this.historyOf(key);
    if (!h.length) return '';
    return new Set(h.filter(unaided).map((e) => dayOf(e.at))).size >= 2 ? 'sure' : 'done';
  }

  // When the task should be practised again (ms), or null for never.
  dueAt(t) {
    if (t.task.review === false) return null;
    const h = this.historyOf(t.key);
    if (!h.length) return null;
    let streak = 0;
    let lastDay = null;
    for (let i = h.length - 1; i >= 0; i--) {
      if (!unaided(h[i])) break;
      const d = dayOf(h[i].at);
      if (d !== lastDay) { streak++; lastDay = d; }
    }
    if (streak >= REVIEW_DAYS.length) return null;
    return midnight(h[h.length - 1].at, REVIEW_DAYS[streak]);
  }

  dueTasks(now = Date.now()) {
    return this.tasks
      .map((t) => ({ t, due: this.dueAt(t) }))
      .filter((x) => x.due !== null && x.due <= now)
      .sort((a, b) => a.due - b.due)
      .map((x) => x.t);
  }

  nextDue() {
    let next = null;
    for (const t of this.tasks) {
      const d = this.dueAt(t);
      if (d !== null && (next === null || d < next)) next = d;
    }
    return next;
  }

  dueCount() { return this.dueTasks().length; }

  dueChanged() {
    const n = this.dueCount();
    this.send('review:count', n);
    this.onDueChange(n);
  }

  async startReview() {
    if (this.review) return;
    const due = this.dueTasks();
    if (!due.length) {
      const next = this.nextDue();
      this.send('review:none', { next: next ? new Date(next).toISOString() : null });
      return;
    }
    const queue = interleave(due.slice(0, REVIEW_MAX * 3)).slice(0, REVIEW_MAX).map((t) => t.key);
    this.review = { queue, pos: 0, returnKey: this.current ? this.current.key : null, solved: new Set(), done: 0, unaided: 0 };
    await this.openReview(0);
  }

  async openReview(pos) {
    const r = this.review;
    r.pos = pos;
    const key = r.queue[pos];
    await this.open(this.indexOf(key), { reset: !r.solved.has(key) });
  }

  async endReview() {
    const r = this.review;
    this.review = null;
    this.send('review:done', { count: r.queue.length, done: r.done, unaided: r.unaided });
    const i = this.indexOf(r.returnKey);
    await this.open(i >= 0 ? i : this.firstOpenIndex());
    this.dueChanged();
  }

  // -------------------------------------------------------------- checks --
  onShellReport(report) {
    this.shell = {
      cwd: report.cwd || '',
      exit: String(report.status),
      cmd: report.cmd || '',
      uid: /^\d+$/.test(String(report.uid ?? '')) ? String(report.uid) : '',
      pid: /^\d+$/.test(String(report.pid || '')) ? String(report.pid) : '',
      user: /^[a-z_][a-z0-9_.-]*\$?$/i.test(String(report.user || '')) ? String(report.user) : '',
    };
    if (this.state && this.shell.cmd) { this.state.commands++; this.state.stuck++; }
    this.send('shell:cwd', this.shell.cwd);
    this.send('shell:uid', this.shell.uid);
    this.send('shell:who', { uid: this.shell.uid, user: this.shell.user });
    this.check({ silent: true });
  }

  async submitAnswer(text) {
    if (!this.state) return;
    this.state.answer = String(text || '').slice(0, 2000);
    this.progress.answers[this.state.key] = this.state.answer;
    this.store.progress.save();
    await this.check({ silent: false, answered: true });
  }

  async check({ silent = true, answered = false } = {}) {
    if (!this.state || this.busy) return;
    if (this.progress.completed[this.state.key] && !this.state.practising) return;
    if (this.state.setup === 'error') return;
    if (this.checking) { this.checkAgain = true; return; }
    this.checking = true;
    const gen = this.generation;
    const t = this.current;
    const objectives = t.task.objectives;
    const feedback = t.task.feedback || [];
    const vars = {
      LL_USER: this.user,
      LL_HOME: this.home,
      LL_LANG: this.lang,
      LL_CWD: this.shell.cwd,
      LL_LAST_EXIT: this.shell.exit,
      LL_LAST_CMD: this.shell.cmd,
      LL_ANSWER: this.state.answer,
      LL_TASK: t.key,
      // the shell in the terminal: its user (root after "sudo -i") and the
      // ids that name its state file (shell_var and friends in checklib)
      LL_SHELL_USER: this.shell.user,
      LL_SHELL_UID: this.shell.uid,
      LL_SHELL_PID: this.shell.pid,
    };
    let results = null;
    try {
      const codes = objectives.map((o) => o.check).concat(feedback.map((f) => f.when));
      const r = await this.linux.runAsRoot(C.buildCheckScript(vars, codes, { functions: t.module.functions || '' }), { timeout: 120000 });
      results = C.parseChecks(r.stdout, codes.length);
    } catch (err) {
      results = null;
    }
    this.checking = false;
    if (gen !== this.generation || !this.state) return;
    if (results) {
      const before = this.state.results.filter(Boolean).length;
      objectives.forEach((o, i) => {
        const passed = results[i].pass;
        if ((o.sticky || o.answer) && passed) this.state.sticky[i] = true;
        this.state.results[i] = passed || this.state.sticky[i];
        this.state.outputs[i] = results[i].output;
      });
      if (answered) {
        const ai = objectives.findIndex((o) => o.answer);
        if (ai >= 0) this.send('task:answer-result', { ok: this.state.results[ai] });
      }
      if (this.state.results.filter(Boolean).length > before) {
        this.state.stuck = 0;
        this.state.progressAt = Date.now();
      }
      // the first matching feedback entry names a typical mistake
      this.state.feedback = this.state.results.every(Boolean)
        ? -1 : feedback.findIndex((f, i) => results[objectives.length + i].pass);
      if (this.state.results.every(Boolean)) this.complete();
    }
    this.pushView();
    if (this.checkAgain) { this.checkAgain = false; this.check({ silent }); }
  }

  complete() {
    const key = this.state.key;
    if (!this.progress.completed[key] || this.state.practising) {
      const entry = {
        at: new Date().toISOString(),
        hints: this.progress.hints[key] || 0,
        solution: !!this.progress.solution[key],
      };
      const first = !this.progress.completed[key];
      this.progress.completed[key] = entry;
      const h = this.progress.history[key] || [];
      h.push(entry);
      this.progress.history[key] = h.slice(-20);
      this.store.progress.save();
      this.state.completedNow = true;
      this.state.practising = false;
      if (this.review && !this.review.solved.has(key)) {
        this.review.solved.add(key);
        this.review.done++;
        if (unaided(entry)) this.review.unaided++;
      }
      this.send('task:completed', { key, first });
      this.dueChanged();
    }
  }

  // ------------------------------------------------------- hints/solution --
  // ms until the next hint may be revealed: 0 = now, -1 = no hints left
  hintWait() {
    const t = this.current;
    const s = this.state;
    if (!t || !s) return -1;
    const shown = this.progress.hints[t.key] || 0;
    if (shown >= t.task.hints.length) return -1;
    const now = Date.now();
    let ready = s.commands > 0 ? now : s.openedAt + FIRST_HINT_MS;
    if (shown > 0 && s.lastHintAt) ready = Math.max(ready, s.lastHintAt + NEXT_HINT_MS);
    return Math.max(0, ready - now);
  }

  hint() {
    if (!this.state) return;
    const t = this.current;
    const shown = this.progress.hints[t.key] || 0;
    if (shown < t.task.hints.length && this.hintWait() === 0) {
      this.progress.hints[t.key] = shown + 1;
      this.state.lastHintAt = Date.now();
      this.state.stuck = 0;
      this.state.progressAt = Date.now();
      this.store.progress.save();
    }
    this.pushView();
  }

  showSolution() {
    if (!this.state) return;
    this.progress.solution[this.current.key] = true;
    this.store.progress.save();
    this.pushView();
  }

  // ---------------------------------------------------------------- view --
  view() {
    const t = this.current;
    if (!t || !this.state) return null;
    const k = t.key;
    const task = t.task;
    const modIndex = this.modules.indexOf(t.module);
    const lesIndex = t.module.lessons.indexOf(t.lesson);
    const done = !!this.progress.completed[k];
    const hintsShown = Math.min(this.progress.hints[k] || 0, task.hints.length);
    const completedCount = this.tasks.filter((x) => this.progress.completed[x.key]).length;
    const isDone = done && !this.state.practising;
    let nudge = '';
    if (!isDone && this.state.stuck >= NUDGE_COMMANDS && Date.now() - this.state.progressAt >= NUDGE_MS) {
      nudge = hintsShown < task.hints.length ? 'hint' : this.progress.solution[k] ? '' : 'solution';
    }
    return {
      key: k,
      module: { number: modIndex + 1, title: this.tx(t.module.title) },
      lesson: { number: lesIndex + 1, title: this.tx(t.lesson.title), explain: this.tx(t.lesson.explain), more: this.tx(t.lesson.more) },
      task: { number: t.index + 1, count: t.lesson.tasks.length },
      goal: this.tx(task.goal),
      objectives: task.objectives.map((o, i) => ({
        text: this.tx(o.text),
        passed: done && !this.state.practising ? true : !!this.state.results[i],
        answer: !!o.answer,
      })),
      feedback: !done && this.state.feedback >= 0 && task.feedback ? this.tx(task.feedback[this.state.feedback]) : '',
      hasAnswer: task.objectives.some((o) => o.answer),
      answer: this.state.answer,
      hints: task.hints.slice(0, hintsShown).map((h) => this.tx(h)),
      hintsTotal: task.hints.length,
      solution: this.progress.solution[k] || (done && !this.state.practising)
        ? { commands: task.solution.commands.replace(/\{user\}/g, this.user).replace(/\{home\}/g, this.home), note: this.tx(task.solution.note) }
        : null,
      solutionRevealed: !!this.progress.solution[k],
      debrief: done ? this.tx(task.debrief) : '',
      done: done && !this.state.practising,
      completedNow: this.state.completedNow,
      practising: this.state.practising,
      setup: this.state.setup,
      setupError: this.state.setupError,
      firstInLesson: t.index === 0,
      position: { index: this.index, total: this.tasks.length, completed: completedCount },
      lastCmd: this.shell.cmd,
      canPrev: this.review ? this.review.pos > 0 : this.index > 0,
      canNext: this.review ? true : this.index < this.tasks.length - 1,
      hintWait: isDone ? -1 : this.hintWait(),
      nudge,
      mastery: this.mastery(k),
      review: this.review ? { pos: this.review.pos + 1, count: this.review.queue.length } : null,
    };
  }

  pushView() { this.send('task:view', this.view()); }

  // Course tree for the overview dialog.
  overview() {
    return this.modules.map((m, mi) => ({
      number: mi + 1,
      title: this.tx(m.title),
      description: this.tx(m.description),
      lessons: m.lessons.map((l, li) => ({
        number: li + 1,
        title: this.tx(l.title),
        tasks: l.tasks.map((t, ti) => {
          const key = `${m.id}/${l.id}/${t.id}`;
          // the first paragraph of the task, as Markdown (the dialog renders
          // keys and code like the task panel and cuts it to one line)
          const para = this.tx(t.goal).replace(/\r\n/g, '\n').split(/\n\s*\n/).map((s) => s.trim()).find(Boolean) || '';
          return {
            key,
            number: ti + 1,
            title: para.replace(/\s*\n\s*/g, ' '),
            done: !!this.progress.completed[key],
            mastery: this.mastery(key),
            due: (() => { const d = this.dueAt({ key, task: t }); return d !== null && d <= Date.now(); })(),
            current: key === (this.current && this.current.key),
          };
        }),
      })),
    }));
  }

  // Glossary terms of all lessons (Help > Glossary), sorted by term. A term
  // can mean something else in a later module ("pattern" for file names in
  // module 5, for grep in module 10), so each module keeps its own entry;
  // within a module the first lesson's text counts.
  glossary() {
    const seen = new Map();
    for (const [mi, m] of this.modules.entries()) {
      for (const l of m.lessons) {
        for (const g of l.glossary || []) {
          const text = g[this.lang] || g.en;
          const k = g.term.toLowerCase();
          const same = [...seen.values()].some((e) => e.key === k && e.text === text);
          if (!same && !seen.has(k + '\u0000' + mi)) seen.set(k + '\u0000' + mi, { key: k, term: g.term, text, module: mi + 1 });
        }
      }
    }
    return [...seen.values()]
      .sort((a, b) => a.term.localeCompare(b.term, 'en', { sensitivity: 'base' }) || a.module - b.module)
      .map(({ key, ...e }) => e);
  }

  // All commands introduced by the lessons, for Help > Command reference.
  reference() {
    const out = [];
    for (const [mi, m] of this.modules.entries()) {
      const items = [];
      for (const l of m.lessons) {
        for (const r of l.reference || []) items.push({ cmd: r.cmd, text: r[this.lang] || r.en });
      }
      if (items.length) out.push({ number: mi + 1, title: this.tx(m.title), items });
    }
    return out;
  }
}

module.exports = { Tutor };
