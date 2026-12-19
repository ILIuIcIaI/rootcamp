'use strict';
/* global Terminal, FitAddon, md, ll */
// The window: task panel on the left, real terminal on the right, status bar
// at the bottom, and a few simple dialogs.

// window.ll is the bridge from preload.js
const $ = (id) => document.getElementById(id);

let UIALL = { de: {}, en: {} };
let S = {};
let settings = { lang: 'en', fontSize: 15, panelVisible: true, panelWidth: 420 };
let view = null;
let lastKey = null;
let explainOpen = true;
let moreOpen = false;
let answerMsg = { text: '', cls: '' };
let shellEnded = false;
let session = null; // { user, home, system, accel } from 'app:ready'
let cwd = '';
let shellUid = '';
let shellUser = '';
let reviewCount = 0;
let ready = false;

function s(key, vars) {
  let text = S[key] || (UIALL.en && UIALL.en[key]) || key;
  if (vars) for (const [k, v] of Object.entries(vars)) text = text.split(`{${k}}`).join(v === undefined || v === null ? '' : v);
  return text;
}
const has = (key) => !!(S[key] || (UIALL.en && UIALL.en[key]));
const esc = (x) => md.esc(x);
md.setLang(settings.lang);

// ------------------------------------------------------------- terminal --
const term = new Terminal({
  fontFamily: '"Cascadia Mono", Consolas, "Courier New", monospace',
  fontSize: settings.fontSize,
  cursorBlink: true,
  scrollback: 5000,
  theme: {
    background: '#0c0c0c', foreground: '#cccccc', cursor: '#ffffff',
    selectionBackground: '#5a5a5a',
    black: '#0c0c0c', red: '#c50f1f', green: '#13a10e', yellow: '#c19c00',
    blue: '#0037da', magenta: '#881798', cyan: '#3a96dd', white: '#cccccc',
    brightBlack: '#767676', brightRed: '#e74856', brightGreen: '#16c60c', brightYellow: '#f9f1a5',
    brightBlue: '#3b78ff', brightMagenta: '#b4009e', brightCyan: '#61d6d6', brightWhite: '#f2f2f2',
  },
});
const fit = new FitAddon.FitAddon();
term.loadAddon(fit);
term.open($('term'));

function b64decode(str) {
  try {
    const bin = atob(str || '');
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  } catch (_) { return ''; }
}

// The shell integration reports every prompt with OSC 6973:
// prompt;<status>;<b64 cwd>;<b64 cmd>;<EUID>;<shell PID>;<user name>
term.parser.registerOscHandler(6973, (data) => {
  const parts = data.split(';');
  if (parts[0] === 'prompt') {
    const part = (i) => (parts[i] === undefined ? '' : parts[i]);
    ll.shellReport({ status: part(1), cwd: b64decode(parts[2]), cmd: b64decode(parts[3]), uid: part(4), pid: part(5), user: part(6) });
    onPrompt();
  }
  return true;
});

term.onData((d) => {
  if (shellEnded) {
    if (d === '\r') { shellEnded = false; resetLost(); term.reset(); ll.termRestart(); }
    return;
  }
  if (ready) watchInput(d); // no tips while Linux starts, stops or is gone
  ll.termInput(d);
});
ll.on('term:data', (d) => term.write(d));
ll.on('term:exit', (e) => {
  shellEnded = true;
  resetLost();
  term.write('\r\n\x1b[7m ' + s('shellEnded') + ' \x1b[0m\r\n');
  if (e && e.error) term.write(e.error + '\r\n');
});
ll.on('term:action', (id) => termAction(id));

let resizeTimer = null;
function doFit() {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    try { fit.fit(); } catch (_) { /* hidden */ }
    ll.termResize(term.cols, term.rows);
  }, 40);
}
new ResizeObserver(doFit).observe($('term-wrap'));

// Copying clears the selection, like in Windows Terminal.
function copySelection() {
  if (!term.hasSelection()) return false;
  ll.clipboardWrite(term.getSelection());
  term.clearSelection();
  return true;
}
// term.paste() uses bracketed paste when the program asks for it (bash does),
// so pasted lines wait for Enter instead of running at once.
function pasteClipboard() {
  ll.clipboardRead().then((text) => { if (text) term.paste(String(text).replace(/\r\n/g, '\n')); }).catch(() => {});
}

function termAction(id) {
  if (id === 'copy') copySelection();
  else if (id === 'paste') pasteClipboard();
  else if (id === 'select-all') term.selectAll();
  else if (id === 'clear') term.clear();
  else if (id === 'reset') { shellEnded = false; resetLost(); term.reset(); }
  else if (id === 'send-ctrl-c') { setXoff(false); ll.termInput('\x03'); }
  else if (id === 'send-ctrl-d') ll.termInput('\x04');
  else if (id === 'send-ctrl-q') { setXoff(false); ll.termInput('\x11'); }
  // not behind an open dialog: the keyboard (Esc, Tab) belongs to the dialog
  if ($('modal').hidden) term.focus();
}

// Right click: copy the selection, or paste when nothing is selected.
$('term-wrap').addEventListener('contextmenu', (e) => {
  e.preventDefault();
  if (!ready || !$('term-overlay').hidden) return;
  if (!copySelection()) pasteClipboard();
});

// ------------------------------------------------------------ lost tips --
// "Am I stuck?" When no prompt comes back within 3 s after Enter, ask what the
// terminal is busy with (a pager, an editor, a password prompt ... see lost.js)
// and show in the status bar how to get out. Ask again every 3 s until the
// next prompt.
const LOST_MS = 3000;
let atPrompt = false;     // the shell shows its prompt and waits for a command
let lostTimer = null;
let lostGen = 0;          // increases whenever the asking stops
let lastFg = null;        // last answer of ll.foreground(): { kind, prog, repl? }
let xoff = false;         // Ctrl+S has paused the output of the terminal
let xoffAt = 0;

const editorInFront = () => !!lastFg && (lastFg.kind === 'vim' || lastFg.kind === 'nano');

function stopLost() {
  lostGen++;
  clearTimeout(lostTimer);
  lostTimer = null;
  lastFg = null;
  renderTip();
}

function resetLost() {
  atPrompt = false;
  xoff = false;
  stopLost();
}

function startLost() {
  stopLost();
  const gen = lostGen;
  const ask = async () => {
    lostTimer = null;
    let r = null;
    try { r = await ll.foreground(); } catch (_) { r = null; }
    if (gen !== lostGen) return;
    lastFg = r && typeof r === 'object' ? r : null;
    if (editorInFront()) xoff = false; // vim and nano switch the pause key off
    renderTip();
    lostTimer = setTimeout(ask, LOST_MS);
  };
  lostTimer = setTimeout(ask, LOST_MS);
}

function onPrompt() {
  atPrompt = true;
  // the prompt reached the window, so the output is not paused (unless Ctrl+S came just now)
  if (xoff && Date.now() - xoffAt > 1000) xoff = false;
  stopLost();
}

function setXoff(on) {
  if (on) xoffAt = Date.now();
  if (xoff === on) return;
  xoff = on;
  renderTip();
}

// The learner's keystrokes on their way to Linux.
function watchInput(d) {
  // Ctrl+S pauses the output (XOFF), Ctrl+Q resumes it; Linux also resumes it
  // on Ctrl+C, Ctrl+Z and Ctrl+\. In vim and nano, Ctrl+S pauses nothing.
  const stop = d.lastIndexOf('\x13');
  const go = Math.max(d.lastIndexOf('\x11'), d.lastIndexOf('\x03'), d.lastIndexOf('\x1a'), d.lastIndexOf('\x1c'));
  if (stop > go && !editorInFront()) setXoff(true);
  else if (go > stop) setXoff(false);
  // Enter at the prompt. Pasted text is no Enter: bash waits for one.
  if (atPrompt && !d.startsWith('\x1b[200~') && /[\r\n]/.test(d)) {
    atPrompt = false;
    startLost();
  }
}

function tipKey(r) {
  if (!r || r.gone || r.shell || !r.kind) return null;
  if (r.kind === 'repl' && r.repl && has('tip_repl_' + r.repl)) return 'tip_repl_' + r.repl;
  if (r.kind === 'password' && r.prog === 'ssh' && has('tip_password_ssh')) return 'tip_password_ssh';
  return has('tip_' + r.kind) ? 'tip_' + r.kind : null;
}

function renderTip() {
  const el = $('st-tip');
  let text = '';
  if (xoff) text = s('tip_xoff');
  else {
    const key = tipKey(lastFg);
    // the program name comes from Linux: no back-ticks or control characters
    if (key) text = s(key, { prog: String(lastFg.prog || '').replace(/[`\u0000-\u001f\u007f]/g, '').slice(0, 40) });
  }
  if (!text) { el.hidden = true; el.textContent = ''; el.title = ''; return; }
  el.innerHTML = `${md.inline(text)} <span class="tip-help">${md.inline(s('tipHelp'))}</span>`;
  el.title = el.textContent;
  el.hidden = false;
}

// ------------------------------------------------------------- shortcuts --
const SHORTCUTS = {
  KeyC: 'copy', KeyV: 'paste', KeyA: 'select-all', KeyH: 'hint', KeyO: 'overview',
  KeyK: 'help-reference', KeyG: 'help-glossary', KeyB: 'toggle-panel', KeyR: 'restart-shell',
  Enter: 'check', NumpadEnter: 'check', PageDown: 'next', PageUp: 'prev',
};
function shortcutOf(ev) {
  if (!ev.ctrlKey || !ev.shiftKey || ev.altKey || ev.metaKey) return null;
  return SHORTCUTS[ev.code] || null;
}
function runShortcut(id) {
  if (['copy', 'paste', 'select-all'].includes(id)) termAction(id);
  else ll.action(id);
}
// In the terminal, Ctrl+C copies when text is selected (otherwise it is ^C for
// Linux) and Ctrl+V pastes, like in Windows Terminal. Never with Alt: AltGr is
// Ctrl+Alt on German keyboards and must keep typing @ { [ ] } \ ~ |.
term.attachCustomKeyEventHandler((ev) => {
  // Alt on its own must not move the keyboard focus into the menu bar (what
  // Electron does when Alt is pressed and released alone): learners hold Alt
  // for nano (Alt+U) and bash (Alt+B), and if they let go too early the
  // terminal would seem dead. Alt+letter always goes to the terminal; AltGr
  // is "AltGraph" and not affected.
  if (ev.key === 'Alt') { ev.preventDefault(); return false; }
  const id = shortcutOf(ev);
  if (id) {
    if (ev.type === 'keydown') { ev.preventDefault(); runShortcut(id); }
    return false;
  }
  if (ev.ctrlKey && !ev.altKey && !ev.metaKey && !ev.shiftKey) {
    if (ev.code === 'KeyV') {
      // preventDefault also stops the browser's own paste (it would paste twice)
      if (ev.type === 'keydown') { ev.preventDefault(); pasteClipboard(); }
      return false;
    }
    if (ev.code === 'KeyC' && ev.type === 'keydown' && term.hasSelection()) {
      ev.preventDefault();
      copySelection();
      return false;
    }
  }
  return true;
});
window.addEventListener('keydown', (ev) => {
  if ($('term').contains(ev.target)) return; // handled above
  const id = shortcutOf(ev);
  if (!id) {
    if (ev.key === 'Escape' && !$('modal').hidden && modalClosable) closeDialog();
    return;
  }
  if (['copy', 'paste', 'select-all'].includes(id) && ev.target.tagName === 'INPUT') return;
  ev.preventDefault();
  runShortcut(id);
});

// ------------------------------------------------------------ splitter --
(function splitter() {
  const sp = $('splitter');
  let dragging = false;
  sp.addEventListener('mousedown', (e) => { dragging = true; e.preventDefault(); });
  window.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    const w = Math.max(280, Math.min(window.innerWidth - 360, e.clientX));
    $('panel').style.width = w + 'px';
  });
  window.addEventListener('mouseup', () => {
    if (!dragging) return;
    dragging = false;
    ll.panelWidth(parseInt($('panel').style.width, 10));
    doFit();
  });
})();

// ------------------------------------------------------------- settings --
ll.on('i18n', (all) => {
  UIALL = all;
  S = all[settings.lang] || all.en;
  md.setLang(settings.lang);
  renderAll();
});
ll.on('settings', (st) => {
  settings = { ...settings, ...st };
  S = UIALL[settings.lang] || UIALL.en || {};
  md.setLang(settings.lang);
  document.documentElement.lang = settings.lang;
  term.options.fontSize = settings.fontSize;
  $('panel').classList.toggle('hidden', !settings.panelVisible);
  $('splitter').classList.toggle('hidden', !settings.panelVisible);
  $('panel').style.width = (settings.panelWidth || 420) + 'px';
  doFit();
  renderAll();
});

// ---------------------------------------------------------------- status --
// The dark area over the terminal while Linux starts, stops or is gone: a
// title, optional lines below it and an optional button.
function overlay(title, lines = [], action = null) {
  const o = $('term-overlay');
  o.textContent = '';
  if (title === null) { o.hidden = true; return; }
  const add = (cls, text) => {
    const el = document.createElement('div');
    el.className = cls;
    el.textContent = text;
    o.appendChild(el);
  };
  add('ov-title', title);
  for (const line of lines) if (line) add('ov-line', line);
  if (action) {
    const btn = document.createElement('button');
    btn.textContent = action.label;
    btn.onclick = action.onClick;
    o.appendChild(btn);
  }
  o.hidden = false;
}
// The overlay is drawn by a function, so that it follows a change of language.
let overlayFn = null;
function setOverlay(fn) {
  overlayFn = fn;
  if (fn) fn(); else overlay(null);
}

ll.on('app:status', (st) => {
  const p = st || {};
  ready = false;
  resetLost();
  setOverlay(() => {
    if (p.phase === 'checking') overlay(s('checking'));
    else if (p.phase === 'booting') {
      overlay(s('booting'), [
        p.step && has('bootStep_' + p.step) ? s('bootStep_' + p.step) : '',
        p.accel === 'tcg' ? s('bootSlow') : '',
      ]);
    } else if (p.phase === 'stopping') overlay(s('stopping'));
    else if (p.phase === 'resetting') overlay(s('resetting'));
    else if (p.phase === 'removing') overlay(s('removing'));
    else overlay(s('loading'));
  });
  // Linux starts again (e.g. Terminal > Restart Linux): "connection lost" is over
  if (dialogKind === 'vm-lost') closeDialog(true);
  renderStatus();
});
ll.on('app:ready', (info) => {
  session = info || {};
  ready = true;
  cwd = '';
  shellUid = '';
  shellUser = '';
  closeDialog(true);
  setOverlay(null);
  shellEnded = false;
  resetLost();
  term.reset();
  doFit();
  term.focus();
  renderStatus();
  if (session.contentErrors && session.contentErrors.length) console.warn(session.contentErrors);
});
ll.on('shell:cwd', (dir) => { cwd = String(dir || ''); renderStatus(); });
// 'shell:who' follows 'shell:uid' and has both values; drawing on 'shell:uid'
// too would show the new uid with the old name for a moment
let whoSeen = false;
ll.on('shell:uid', (uid) => { shellUid = String(uid || ''); if (!whoSeen) renderStatus(); });
ll.on('shell:who', (w) => {
  whoSeen = true;
  shellUid = String((w && w.uid) || '');
  shellUser = String((w && w.user) || '');
  renderStatus();
});
ll.on('review:count', (n) => { reviewCount = Number(n) || 0; renderStatus(); });
// a click on the status bar takes the focus away from the terminal: give it back
$('st-review').onclick = () => { ll.action('review'); term.focus(); };

function shortPath(p) {
  if (session && session.home && (p === session.home || p.startsWith(session.home + '/'))) return '~' + p.slice(session.home.length);
  return p;
}

function renderStatus() {
  const asRoot = shellUid === '0';
  const own = session ? session.user || '' : '';
  const user = shellUser || (asRoot ? 'root' : own);
  let who = user;
  if (user && own && user !== own) {
    // in the shell of another user (sudo -i, su): say how to get back
    const tpl = S.otherUser || (UIALL.en && UIALL.en.otherUser) || '';
    who = tpl.includes('{user}') ? s('otherUser', { user }) : `${user} (${s('otherUser')})`;
  }
  const sys = $('st-system');
  sys.textContent = session ? `${session.system || 'Debian GNU/Linux'} · ${who}` : 'Rootcamp';
  sys.classList.toggle('root', !!session && asRoot);
  // ~ is the learner's home only in the learner's own shell
  $('st-cwd').textContent = cwd ? (user === own ? shortPath(cwd) : cwd) : '';

  const rv = $('st-review');
  const showReview = ready && reviewCount > 0 && !(view && view.review);
  rv.hidden = !showReview;
  rv.textContent = showReview
    ? '↻ ' + (reviewCount === 1 && has('reviewStatus1') ? s('reviewStatus1') : s('reviewStatus', { n: reviewCount }))
    : '';

  const acc = $('st-accel');
  const slow = !!session && session.accel === 'tcg';
  acc.hidden = !slow;
  acc.textContent = slow ? s('accel_tcg') : '';
  acc.title = slow ? s('accelTcgHint') : '';

  if (view) {
    $('st-task').textContent = `${s('module')} ${view.module.number} · ${s('lesson')} ${view.module.number}.${view.lesson.number} · ${s('taskOf', { n: view.task.number, m: view.task.count })}`;
    $('st-progress').textContent = s('progress', { c: view.position.completed, t: view.position.total });
  } else {
    $('st-task').textContent = '';
    $('st-progress').textContent = '';
  }
}

// ----------------------------------------------------------- task panel --
// The tutor makes the first hint (and each further one) wait a little.
let hintReadyAt = 0;
let hintTimer = null;
function noteHintWait(v) {
  clearTimeout(hintTimer);
  hintReadyAt = v.hintWait > 0 ? Date.now() + v.hintWait : 0;
  if (hintReadyAt) hintTimer = setTimeout(setButtons, v.hintWait + 50);
}

ll.on('task:view', (v) => {
  if (!v) return;
  noteHintWait(v);
  if (!view || v.key !== view.key) {
    if (!view || v.lesson.title !== view.lesson.title) moreOpen = false;
    explainOpen = v.firstInLesson;
    answerMsg = { text: '', cls: '' };
    lastKey = v.key;
    view = v;
    renderTask(true);
  } else {
    view = v;
    renderTask(false);
  }
  renderStatus();
});
ll.on('task:answer-result', (r) => {
  answerMsg = r.ok ? { text: s('answerRight'), cls: 'good' } : { text: s('answerWrong'), cls: 'bad' };
  renderTask(false);
});
ll.on('task:completed', () => { /* the next view shows the success box */ });

function renderAll() {
  if (overlayFn) overlayFn();
  renderTask(false);
  renderStatus();
  renderTip();
  setButtons();
}

function renderTask(scrollTop) {
  const box = $('panel-content');
  const scroller = $('panel-scroll');
  if (!view) { box.innerHTML = ''; setButtons(); return; }
  const v = view;
  const prevInput = $('answer-input');
  const hadFocus = prevInput && document.activeElement === prevInput;
  const typed = prevInput ? prevInput.value : v.answer;
  const selStart = prevInput ? prevInput.selectionStart : null;
  const keepScroll = scroller.scrollTop;

  let h = '<div class="crumbs">';
  if (v.review) {
    h += `<div class="rev">${esc(s('reviewCrumb', { pos: v.review.pos, count: v.review.count, n: v.review.pos, m: v.review.count }))}</div>`;
  }
  h += `<div class="mod">${esc(s('module'))} ${v.module.number} · ${esc(v.module.title)}</div>`;
  h += `<div class="les">${v.module.number}.${v.lesson.number} ${esc(v.lesson.title)}</div>`;
  h += `<div class="pos">${esc(s('taskOf', { n: v.task.number, m: v.task.count }))}</div></div>`;

  h += `<fieldset class="explain"><legend><button class="link" id="toggle-explain">${esc(s('explanation'))} ${explainOpen ? '▾' : '▸'}</button></legend>`;
  if (explainOpen) {
    h += `<div class="text">${md.render(v.lesson.explain)}</div>`;
    if (v.lesson.more) {
      h += `<details class="more"${moreOpen ? ' open' : ''}><summary>${esc(s('more'))}</summary><div class="text">${md.render(v.lesson.more)}</div></details>`;
    }
  }
  else h += `<div class="muted small"><button class="link" id="toggle-explain2">${esc(s('showExplanation'))}</button></div>`;
  h += '</fieldset>';

  h += `<fieldset><legend>${esc(s('task'))}</legend><div class="text">${md.render(v.goal)}</div></fieldset>`;

  h += `<fieldset><legend>${esc(s('goals'))}</legend><ul class="objectives">`;
  for (const o of v.objectives) {
    h += `<li class="${o.passed ? 'ok' : ''}"><input type="checkbox" disabled ${o.passed ? 'checked' : ''}><span class="otext text">${md.inline(o.text)}</span></li>`;
  }
  h += '</ul>';
  if (v.feedback) h += `<div class="feedback text">${md.render(v.feedback)}</div>`;
  if (v.hasAnswer && !v.done) {
    h += `<div class="answer-row"><input type="text" id="answer-input" spellcheck="false" autocomplete="off" placeholder="${esc(s('answerPlaceholder'))}">` +
      `<button id="answer-btn">${esc(s('submit'))}</button></div>`;
    h += `<div class="answer-msg ${answerMsg.cls}">${esc(answerMsg.text)}</div>`;
  }
  h += '</fieldset>';

  // stuck for a while: a calm pointer to the next hint or the solution
  if (!v.done && (v.nudge === 'hint' || v.nudge === 'solution')) {
    h += `<div class="nudge">${md.inline(s(v.nudge === 'hint' ? 'nudgeHint' : 'nudgeSolution'))}</div>`;
  }

  if (v.setup === 'running') h += `<div class="info">${esc(s('preparing'))}</div>`;
  if (v.setup === 'error') {
    h += `<div class="error-box"><strong>${esc(s('setupError'))}</strong><pre>${esc(v.setupError)}</pre>` +
      `<button id="retry-setup">${esc(s('retry'))}</button></div>`;
  }
  if (v.practising) h += `<div class="info">${esc(s('practising'))}</div>`;

  if (v.done) {
    h += '<div class="success">';
    h += `<div class="title">✔ ${esc(v.completedNow ? s('solved') : s('solvedBefore'))}</div>`;
    if (v.debrief) h += `<div class="text">${md.render(v.debrief)}</div>`;
    if (v.solution) {
      h += `<div class="text"><p><strong>${esc(s('sampleSolution'))}:</strong></p><pre class="code">${esc(v.solution.commands.trim())}</pre>`;
      if (v.solution.note) h += md.render(v.solution.note);
      h += '</div>';
    }
    if (!v.completedNow) h += `<p><button id="practise">${esc(s('practiseAgain'))}</button></p>`;
    h += '</div>';
  } else {
    if (v.hints.length) {
      h += `<fieldset class="hints"><legend>${esc(s('hint'))}</legend><ol>`;
      for (const hint of v.hints) h += `<li class="text">${md.render(hint)}</li>`;
      h += '</ol></fieldset>';
    }
    if (v.solution) {
      h += `<fieldset><legend>${esc(s('solution'))}</legend><div class="text"><pre class="code">${esc(v.solution.commands.trim())}</pre>`;
      if (v.solution.note) h += md.render(v.solution.note);
      h += '</div></fieldset>';
    }
  }

  box.innerHTML = h;
  scroller.scrollTop = scrollTop ? 0 : keepScroll;

  const more = box.querySelector('details.more');
  if (more) more.addEventListener('toggle', () => { moreOpen = more.open; });
  const toggle = () => { explainOpen = !explainOpen; renderTask(false); };
  $('toggle-explain').onclick = toggle;
  if ($('toggle-explain2')) $('toggle-explain2').onclick = toggle;
  const input = $('answer-input');
  if (input) {
    input.value = typed || '';
    if (hadFocus) {
      input.focus();
      if (selStart !== null) input.setSelectionRange(selStart, selStart);
    }
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); submitAnswer(); }
    });
    $('answer-btn').onclick = submitAnswer;
  }
  if ($('retry-setup')) $('retry-setup').onclick = () => ll.action('reset-task');
  if ($('practise')) $('practise').onclick = () => { ll.action('reset-task'); term.focus(); };
  setButtons();
}

function submitAnswer() {
  const input = $('answer-input');
  if (!input) return;
  answerMsg = { text: '…', cls: '' };
  ll.answer(input.value);
}

function setButtons() {
  const v = view;
  const b = (id) => $(id);
  b('btn-prev').textContent = s('back');
  b('btn-next').textContent = s('next');
  b('btn-check').textContent = s('check');
  b('btn-solution').textContent = s('showSolution');
  if (!v) {
    ['btn-prev', 'btn-next', 'btn-check', 'btn-solution', 'btn-hint'].forEach((id) => { b(id).disabled = true; });
    b('btn-hint').textContent = s('hint');
    return;
  }
  b('btn-prev').disabled = !v.canPrev;
  b('btn-next').disabled = !v.canNext;
  b('btn-next').classList.toggle('default', v.done);
  b('btn-check').disabled = v.done || v.setup === 'running';
  b('btn-solution').disabled = v.done || !!v.solution;
  const allHints = v.hints.length >= v.hintsTotal;
  const waiting = !v.done && !allHints && hintReadyAt > Date.now();
  b('btn-hint').textContent = s('hintButton', { n: v.hints.length, m: v.hintsTotal });
  b('btn-hint').title = allHints ? s('noMoreHints') : waiting ? s(v.hints.length ? 'hintWaitNext' : 'hintWaitFirst') : '';
  b('btn-hint').disabled = v.done || allHints || waiting;
}

$('btn-prev').onclick = () => { ll.action('prev'); term.focus(); };
$('btn-next').onclick = () => { ll.action('next'); term.focus(); };
$('btn-check').onclick = () => { ll.action('check'); term.focus(); };
$('btn-hint').onclick = () => { ll.action('hint'); };
$('btn-solution').onclick = () => {
  openDialog({
    title: s('showSolution'),
    html: `<div class="text"><p>${esc(s('confirmSolution'))}</p></div>`,
    buttons: [
      { label: s('showSolution'), onClick: () => { closeDialog(); ll.action('solution'); } },
      { label: has('cancel') ? s('cancel') : (settings.lang === 'de' ? 'Abbrechen' : 'Cancel'), primary: true, onClick: () => { closeDialog(); term.focus(); } },
    ],
  });
};

// --------------------------------------------------------------- dialogs --
let modalClosable = true;
let dialogKind = '';      // which dialog is open, when it matters ('vm-lost')
// note: HTML (escaped by the caller) on the left of the button row
function openDialog({ title, html, buttons = [], wide = false, closable = true, note = '', kind = '' }) {
  modalClosable = closable;
  dialogKind = kind;
  $('dialog-title').textContent = title || 'Rootcamp';
  $('dialog-body').innerHTML = html || '';
  $('dialog-body').scrollTop = 0;
  const bar = $('dialog-buttons');
  bar.innerHTML = '';
  if (note) {
    const el = document.createElement('span');
    el.className = 'dialog-note';
    el.innerHTML = note;
    bar.appendChild(el);
  }
  for (const btn of buttons) {
    const el = document.createElement('button');
    el.textContent = btn.label;
    if (btn.primary) el.classList.add('default');
    if (btn.id) el.id = btn.id;
    el.onclick = btn.onClick;
    bar.appendChild(el);
  }
  document.querySelector('.dialog').classList.toggle('wide', wide);
  $('dialog-x').style.visibility = closable ? 'visible' : 'hidden';
  $('modal').hidden = false;
  const first = bar.querySelector('button.default') || bar.querySelector('button');
  if (first) first.focus();
}
function closeDialog(force) {
  if (!force && !modalClosable) return;
  $('modal').hidden = true;
  $('dialog-body').innerHTML = '';
  dialogKind = '';
  if (ready) term.focus();
  else {
    // Linux is gone: the button on the dark area over the terminal is the way on
    const btn = $('term-overlay').hidden ? null : $('term-overlay').querySelector('button');
    if (btn) btn.focus();
  }
}
$('dialog-x').onclick = () => closeDialog();
const closeButton = () => ({ label: s('close'), primary: true, onClick: () => closeDialog() });

ll.on('dialog:help', (page) => {
  const lines = page.markdown.split('\n');
  let title = 'Rootcamp';
  if (/^#\s/.test(lines[0])) title = lines.shift().replace(/^#\s+/, '');
  openDialog({ title, html: `<div class="text">${md.render(lines.join('\n'))}</div>`, buttons: [closeButton()] });
});

ll.on('dialog:overview', (tree) => {
  let h = '<div class="tree">';
  for (const m of tree) {
    const done = m.lessons.reduce((a, l) => a + l.tasks.filter((t) => t.done).length, 0);
    const total = m.lessons.reduce((a, l) => a + l.tasks.length, 0);
    h += `<div class="tmod">${m.number}. ${esc(m.title)} <span class="count">(${done}/${total})</span><div class="desc">${esc(m.description)}</div></div>`;
    for (const l of m.lessons) {
      h += `<div class="tles">${m.number}.${l.number} ${esc(l.title)}</div>`;
      for (const t of l.tasks) {
        // ✓ solved, ✓✓ sure (solved without help on two days), ↻ review due
        const sure = t.mastery === 'sure';
        h += `<div class="ttask ${t.current ? 'current' : ''}" data-key="${esc(t.key)}">` +
          `<span class="mark"${sure ? ` title="${esc(s('masterySure'))}"` : ''}>${sure ? '✓✓' : t.done ? '✓' : ''}</span>` +
          `<span class="due">${t.due ? '↻' : ''}</span><span class="ttitle">${md.inline(t.title)}</span></div>`;
      }
    }
  }
  h += '</div>';
  const openCurrent = () => {
    const cur = document.querySelector('.ttask.current');
    if (cur) ll.openTask(cur.dataset.key);
    closeDialog();
  };
  openDialog({
    title: s('overviewTitle'), html: h, wide: true, note: esc(s('overviewLegend')),
    buttons: [{ label: s('open'), onClick: openCurrent }, closeButton()],
  });
  for (const el of document.querySelectorAll('.ttask')) {
    el.ondblclick = () => { ll.openTask(el.dataset.key); closeDialog(); };
    el.onclick = () => {
      for (const x of document.querySelectorAll('.ttask.current')) x.classList.remove('current');
      el.classList.add('current');
    };
    el.onkeydown = (e) => { if (e.key === 'Enter') { ll.openTask(el.dataset.key); closeDialog(); } };
    el.tabIndex = 0;
  }
  const cur = document.querySelector('.ttask.current');
  if (cur) cur.scrollIntoView({ block: 'center' });
});

ll.on('dialog:reference', (groups) => {
  let h = '<div class="text">';
  for (const g of groups) {
    h += `<h3>${g.number}. ${esc(g.title)}</h3><table class="ref-table">`;
    for (const it of g.items) h += `<tr><td>${esc(it.cmd)}</td><td>${md.inline(it.text)}</td></tr>`;
    h += '</table>';
  }
  h += '</div>';
  openDialog({ title: s('referenceTitle'), html: h, wide: true, buttons: [closeButton()] });
});

// Glossary: every term of the course; the search filters by term and text.
ll.on('dialog:glossary', (items) => {
  const list = Array.isArray(items) ? items : [];
  let h = `<div class="gloss-search"><input type="text" id="gloss-q" spellcheck="false" autocomplete="off" placeholder="${esc(s('glossarySearch'))}"></div><div class="gloss">`;
  for (const g of list) {
    const text = String(g.text || '');
    h += '<div class="gentry">' +
      `<div class="ghead"><strong class="gterm">${esc(g.term)}</strong><span class="gmod">${esc(s('glossaryModule', { module: g.module, n: g.module }))}</span></div>` +
      `<div class="gtext text">${text.includes('\n') ? md.render(text) : md.inline(text)}</div></div>`;
  }
  h += `</div><div class="gloss-empty muted"${list.length ? ' hidden' : ''}>${esc(s('glossaryEmpty'))}</div>`;
  openDialog({ title: s('glossaryTitle'), html: h, buttons: [closeButton()] });
  // compare without case and accents: "uber" finds "über"
  const norm = (x) => x.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  const entries = [...document.querySelectorAll('.gloss .gentry')].map((el) => ({
    el, hay: norm(el.querySelector('.gterm').textContent + ' ' + el.querySelector('.gtext').textContent),
  }));
  const q = $('gloss-q');
  q.addEventListener('input', () => {
    const words = norm(q.value).split(/\s+/).filter(Boolean);
    let hits = 0;
    for (const e of entries) {
      const show = words.every((w) => e.hay.includes(w));
      e.el.hidden = !show;
      if (show) hits++;
    }
    document.querySelector('.gloss-empty').hidden = hits > 0;
  });
  q.focus();
});

// ---------------------------------------------------------------- reviews --
function longDate(d) {
  const opts = { weekday: 'long', day: 'numeric', month: 'long' };
  if (d.getFullYear() !== new Date().getFullYear()) opts.year = 'numeric';
  try { return d.toLocaleDateString(settings.lang === 'de' ? 'de-DE' : 'en-GB', opts); } catch (_) { return d.toDateString(); }
}
ll.on('review:none', (r) => {
  const next = r && r.next ? new Date(r.next) : null;
  const later = next && !isNaN(next.getTime()) ? s('reviewNext', { date: longDate(next) }) : s('reviewNothingYet');
  openDialog({
    title: s('reviewNoneTitle'),
    html: `<div class="text">${md.render(s('reviewNone'))}${md.render(later)}</div>`,
    buttons: [closeButton()],
  });
});
ll.on('review:done', (r) => {
  const x = r || {};
  openDialog({
    title: s('reviewDoneTitle'),
    html: `<div class="text">${md.render(s('reviewDone', { count: x.count || 0, done: x.done || 0, unaided: x.unaided || 0 }))}</div>`,
    buttons: [closeButton()],
  });
});

// --------------------------------------------------------------- Linux VM --
function restartLinux() {
  // no button any more until 'app:status' arrives: a second click must not
  // start Linux a second time
  setOverlay(() => overlay(s('loading')));
  closeDialog(true);
  ll.action('restart-linux');
}
// Linux stopped unexpectedly (crash, "sudo poweroff", ...).
ll.on('vm:lost', (info) => {
  // During the setup (its dialogs cannot be closed) the setup reports the
  // failure itself and offers "Check again"; Restart Linux does nothing there.
  if (!$('modal').hidden && !modalClosable) return;
  const reason = String((info && info.reason) || '');
  ready = false;
  shellEnded = false;
  resetLost();
  setOverlay(() => overlay(s('vmLostTitle'), [], { label: s('restartLinux'), onClick: restartLinux }));
  renderStatus();
  openDialog({
    title: s('vmLostTitle'), kind: 'vm-lost',
    html: `<div class="text">${md.render(s('vmLost'))}</div>` + (reason ? `<pre class="detail">${esc(reason.slice(-2000))}</pre>` : ''),
    buttons: [
      { label: s('restartLinux'), primary: true, onClick: restartLinux },
      { label: s('close'), onClick: () => closeDialog() },
    ],
  });
});

// ----------------------------------------------------------------- setup --
let setupLog = '';
let reservedUsers = [];
ll.on('setup:show', (info) => {
  const st = info || {};
  if (Array.isArray(st.reservedUsers)) reservedUsers = st.reservedUsers;
  ready = false;
  resetLost();
  setOverlay(() => overlay(''));
  if (st.stage === 'noqemu') {
    openDialog({
      title: s('noQemuTitle'), closable: false,
      html: `<div class="text">${md.render(s('noQemu'))}</div>` + (st.detail ? `<pre class="detail">${esc(String(st.detail).slice(0, 2000))}</pre>` : ''),
      buttons: [{ label: s('tryAgain'), primary: true, onClick: () => { closeDialog(true); ll.setupRetry(); } }],
    });
    return;
  }
  const html = `<div class="text">${md.render(s(st.bundled ? 'setupIntro' : 'setupIntroDownload', { mb: st.downloadMB, folder: st.folder }))}</div>` +
    `<fieldset><legend>${esc(s('userName'))} / ${esc(s('password'))}</legend>` +
    `<div class="text"><p>${md.inline(s('setupAccount'))}</p></div>` +
    `<div class="form-row"><label for="su-user">${esc(s('userName'))}</label><input type="text" id="su-user" spellcheck="false" autocomplete="off" value="${esc(st.suggestedUser || '')}"></div>` +
    `<div class="form-row"><span></span><span class="muted small">${esc(s('userHint'))}</span></div>` +
    `<div class="form-row"><label for="su-pw">${esc(s('password'))}</label><input type="password" id="su-pw" autocomplete="new-password"></div>` +
    `<div class="form-row"><label for="su-pw2">${esc(s('password2'))}</label><input type="password" id="su-pw2" autocomplete="new-password"></div>` +
    '<div class="form-msg" id="su-msg"></div></fieldset>';
  openDialog({
    title: s('setupTitle'), closable: false, html,
    buttons: [{ label: s('install'), primary: true, id: 'su-go', onClick: startSetup }],
  });
  $('su-user').focus();
  for (const id of ['su-user', 'su-pw', 'su-pw2']) {
    $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') startSetup(); });
  }
});

function startSetup() {
  const user = $('su-user').value.trim();
  const pw = $('su-pw').value;
  const pw2 = $('su-pw2').value;
  const msg = $('su-msg');
  if (!/^[a-z_][a-z0-9_-]{0,31}$/.test(user)) { msg.textContent = s('userInvalid'); return; }
  if (reservedUsers.includes(user)) { msg.textContent = s('userReserved'); return; }
  if (!pw) { msg.textContent = s('pwEmpty'); return; }
  if (pw !== pw2) { msg.textContent = s('pwMismatch'); return; }
  setupLog = '';
  openDialog({
    title: s('setupTitle'), closable: false,
    html: '<p id="su-stage">…</p><progress id="su-progress"></progress><div id="su-bytes" class="small muted"></div>' +
      `<details><summary>${esc(s('details'))}</summary><div class="log" id="su-log"></div></details>`,
    buttons: [],
  });
  ll.setupStart(user, pw);
}
ll.on('setup:stage', (stage) => {
  const el = $('su-stage');
  if (el) el.textContent = s('stage_' + stage);
  // a new stage: the bar runs without a value until the download reports bytes
  const bar = $('su-progress');
  if (bar) {
    if (stage === 'done') { bar.max = 1; bar.value = 1; } else bar.removeAttribute('value');
  }
  if ($('su-bytes')) $('su-bytes').textContent = '';
});
// Download progress in bytes; MB as on the welcome page (1 MB = 1,000,000 bytes).
ll.on('setup:progress', (p) => {
  const bar = $('su-progress');
  const txt = $('su-bytes');
  if (!bar || !txt || !p) return;
  const received = Math.max(0, Number(p.received) || 0);
  const total = Math.max(0, Number(p.total) || 0);
  const mb = (x) => Math.round(x / 1e6);
  if (total > 0) {
    bar.max = total;
    bar.value = Math.min(received, total);
    txt.textContent = s('setupProgress', { pct: Math.min(100, Math.floor((received * 100) / total)), done: mb(received), total: mb(total) });
  } else {
    bar.removeAttribute('value');
    txt.textContent = `${mb(received)} MB`;
  }
});
ll.on('setup:log', (text) => {
  setupLog += text;
  if (setupLog.length > 60000) setupLog = setupLog.slice(-60000);
  const el = $('su-log');
  if (el) { el.textContent = setupLog; el.scrollTop = el.scrollHeight; }
});
ll.on('setup:error', (err) => {
  openDialog({
    title: s('setupFailed'), closable: false,
    html: `<div class="error-box"><strong>${esc(s('setupFailed'))}</strong><pre>${esc(String(err).slice(-4000))}</pre></div>` +
      (setupLog ? `<details><summary>${esc(s('details'))}</summary><div class="log">${esc(setupLog.slice(-20000))}</div></details>` : ''),
    buttons: [{ label: s('tryAgain'), primary: true, onClick: () => { closeDialog(true); ll.setupRetry(); } }],
  });
});

// ------------------------------------------------------------------ go --
setOverlay(() => overlay('…'));
renderAll();
ll.hello();
