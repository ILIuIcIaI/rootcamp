'use strict';
// The only bridge between the window (renderer) and the main process.

const { contextBridge, ipcRenderer } = require('electron');

const CHANNELS_IN = new Set([
  'settings', 'i18n', 'app:status', 'app:ready',
  'setup:show', 'setup:log', 'setup:stage', 'setup:progress', 'setup:error', 'vm:lost',
  'term:data', 'term:exit', 'term:action',
  'shell:cwd', 'shell:uid', 'shell:who', 'task:view', 'task:completed', 'task:answer-result',
  'dialog:overview', 'dialog:reference', 'dialog:help', 'dialog:glossary',
  'review:count', 'review:none', 'review:done',
]);

contextBridge.exposeInMainWorld('ll', {
  hello: () => ipcRenderer.send('app:hello'),
  action: (id) => ipcRenderer.send('action', id),
  termInput: (data) => ipcRenderer.send('term:input', data),
  termResize: (cols, rows) => ipcRenderer.send('term:resize', { cols, rows }),
  termRestart: () => ipcRenderer.send('term:restart'),
  shellReport: (report) => ipcRenderer.send('shell:report', report),
  answer: (text) => ipcRenderer.send('task:answer', text),
  openTask: (key) => ipcRenderer.send('task:open', key),
  setupStart: (user, password) => ipcRenderer.send('setup:start', { user, password }),
  setupRetry: () => ipcRenderer.send('setup:retry'),
  panelWidth: (w) => ipcRenderer.send('settings:panelWidth', w),
  clipboardRead: () => ipcRenderer.invoke('clipboard:read'),
  clipboardWrite: (text) => ipcRenderer.send('clipboard:write', text),
  foreground: () => ipcRenderer.invoke('fg:query'),
  on: (channel, fn) => {
    if (!CHANNELS_IN.has(channel)) throw new Error('unknown channel ' + channel);
    ipcRenderer.on(channel, (_e, payload) => fn(payload));
  },
});
