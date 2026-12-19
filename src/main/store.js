'use strict';
// Settings and learning progress, stored as JSON in the app's data folder
// (%APPDATA%\Rootcamp). Writes go to a temporary file first, so a crash
// never leaves a half-written file behind.

const fs = require('fs');
const path = require('path');

class JsonFile {
  constructor(file, defaults) {
    this.file = file;
    this.data = { ...defaults };
    try {
      const loaded = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (loaded && typeof loaded === 'object') this.data = { ...defaults, ...loaded };
    } catch (_) { /* first start or unreadable: use defaults */ }
    this.timer = null;
  }

  save() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.saveNow(), 200);
  }

  saveNow() {
    clearTimeout(this.timer);
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
      fs.renameSync(tmp, this.file);
    } catch (err) {
      console.error('could not save', this.file, err);
    }
  }
}

function openStore(dir, systemLang) {
  const settings = new JsonFile(path.join(dir, 'settings.json'), {
    lang: systemLang === 'de' ? 'de' : 'en',
    fontSize: 15,
    panelVisible: true,
    panelWidth: 420,
  });
  const progress = new JsonFile(path.join(dir, 'progress.json'), {
    version: 1,
    current: null,      // key of the task that is open
    completed: {},      // key -> { at, hints, solution }
    setup: {},          // key -> true once the task's setup ran
    hints: {},          // key -> number of hints revealed
    solution: {},       // key -> true when the solution was revealed
    answers: {},        // key -> last answer typed
    history: {},        // key -> [{ at, hints, solution }] every time the task was solved
  });
  return { settings, progress };
}

module.exports = { openStore };
