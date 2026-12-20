'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const channels = ['team-board', 'board-open-card', 'account-display-reorder', 'claim-options', 'claim-token-status', 'claim-token-save', 'claim-token-clear', 'claim-configure', 'claim-start', 'claim-submit', 'state', 'add', 'update', 'select', 'remove', 'settings', 'save', 'navigate', 'overlay', 'open-data', 'prompt-save', 'prompt-delete', 'copy-prompt', 'zoom', 'platform-add', 'task-add', 'task-action', 'task-clear', 'task-archive', 'open-worker', 'open-task-chat', 'copy-api-key', 'copy-mcp-config', 'rotate-api-key', 'import-accounts', 'open-verification', 'profile-presets', 'task-plan', 'task-batch', 'adapter-check', 'claim-composer-check', 'check-quota', 'open-studio', 'media-task-add', 'reveal-media', 'open-media', 'sync-sessions', 'reset-account-health'];
contextBridge.exposeInMainWorld('muse', {
  call: (action, data) => {
    if (!channels.includes(action)) return Promise.reject(new Error('操作不可用'));
    return ipcRenderer.invoke('muse:' + action, data);
  },
  onState: callback => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('muse:state', handler);
    return () => ipcRenderer.removeListener('muse:state', handler);
  },
  onPage: callback => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('muse:page', handler);
    return () => ipcRenderer.removeListener('muse:page', handler);
  },
  onNotice: callback => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('muse:notice', handler);
    return () => ipcRenderer.removeListener('muse:notice', handler);
  }
});
