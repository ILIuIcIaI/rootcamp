'use strict';
// The classic menu bar of the main window (File, Task, Terminal, View,
// Language, Help). Shortcuts use Ctrl+Shift so that every plain Ctrl key
// still reaches the terminal (Ctrl+C, Ctrl+R, Ctrl+A, ... matter in Linux).
// The keys are handled by the window itself (renderer/app.js); the menu only
// shows them, so the terminal never swallows or receives them by accident.

const { Menu } = require('electron');
const { t } = require('./i18n');

function buildMenu({ lang, fontSize, panelVisible, dueCount = 0, onAction }) {
  const L = (k) => t(lang, k);
  const a = (id) => () => onAction(id);
  const template = [
    {
      label: L('mFile'),
      submenu: [
        { label: L('mOverview'), accelerator: 'CmdOrCtrl+Shift+O', registerAccelerator: false, click: a('overview') },
        { label: dueCount > 0 ? L('mReviewDue').replace('{n}', dueCount) : L('mReview'), click: a('review') },
        { type: 'separator' },
        { label: L('mResetProgress'), click: a('reset-progress') },
        { label: L('mResetLinux'), click: a('reset-linux') },
        { type: 'separator' },
        { label: L('mExit'), accelerator: 'Alt+F4', click: a('exit') },
      ],
    },
    {
      label: L('mTask'),
      submenu: [
        { label: L('mCheckNow'), accelerator: 'CmdOrCtrl+Shift+Enter', registerAccelerator: false, click: a('check') },
        { label: L('mHint'), accelerator: 'CmdOrCtrl+Shift+H', registerAccelerator: false, click: a('hint') },
        { label: L('mSolution'), click: a('solution') },
        { type: 'separator' },
        { label: L('mPrev'), accelerator: 'CmdOrCtrl+Shift+PageUp', registerAccelerator: false, click: a('prev') },
        { label: L('mNext'), accelerator: 'CmdOrCtrl+Shift+PageDown', registerAccelerator: false, click: a('next') },
        { type: 'separator' },
        { label: L('mResetTask'), click: a('reset-task') },
      ],
    },
    {
      label: L('mTerminal'),
      submenu: [
        { label: L('mCopy'), accelerator: 'CmdOrCtrl+Shift+C', registerAccelerator: false, click: a('copy') },
        { label: L('mPaste'), accelerator: 'CmdOrCtrl+Shift+V', registerAccelerator: false, click: a('paste') },
        { label: L('mSelectAll'), accelerator: 'CmdOrCtrl+Shift+A', registerAccelerator: false, click: a('select-all') },
        { type: 'separator' },
        { label: L('mSendCtrlC'), click: a('send-ctrl-c') },
        { label: L('mSendCtrlD'), click: a('send-ctrl-d') },
        { label: L('mSendCtrlQ'), click: a('send-ctrl-q') },
        { type: 'separator' },
        { label: L('mClear'), click: a('clear') },
        { label: L('mRestartShell'), accelerator: 'CmdOrCtrl+Shift+R', registerAccelerator: false, click: a('restart-shell') },
        { label: L('mRestartLinux'), click: a('restart-linux') },
      ],
    },
    {
      label: L('mView'),
      submenu: [
        { label: L('mPanel'), type: 'checkbox', checked: panelVisible, accelerator: 'CmdOrCtrl+Shift+B', registerAccelerator: false, click: a('toggle-panel') },
        {
          label: L('mFontSize'),
          submenu: [
            { label: L('mFontSmall'), type: 'radio', checked: fontSize === 13, click: a('font-13') },
            { label: L('mFontMedium'), type: 'radio', checked: fontSize === 15, click: a('font-15') },
            { label: L('mFontLarge'), type: 'radio', checked: fontSize === 17, click: a('font-17') },
            { label: L('mFontHuge'), type: 'radio', checked: fontSize === 20, click: a('font-20') },
          ],
        },
      ],
    },
    {
      label: L('mLanguage'),
      submenu: [
        { label: '&Deutsch', type: 'radio', checked: lang === 'de', click: a('lang-de') },
        { label: '&English', type: 'radio', checked: lang === 'en', click: a('lang-en') },
      ],
    },
    {
      label: L('mHelp'),
      submenu: [
        { label: L('mHowItWorks'), click: a('help-how') },
        { label: L('mStuck'), click: a('help-stuck') },
        { type: 'separator' },
        { label: L('mReference'), accelerator: 'CmdOrCtrl+Shift+K', registerAccelerator: false, click: a('help-reference') },
        { label: L('mGlossary'), accelerator: 'CmdOrCtrl+Shift+G', registerAccelerator: false, click: a('help-glossary') },
        { label: L('mKeys'), click: a('help-keys') },
        { label: L('mKeyboard'), click: a('help-keyboard') },
        { type: 'separator' },
        { label: L('mHowChecked'), click: a('help-checks') },
        { type: 'separator' },
        { label: L('mAbout'), click: a('about') },
      ],
    },
  ];
  return Menu.buildFromTemplate(template);
}

module.exports = { buildMenu };
