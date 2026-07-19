const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  getSources: () => ipcRenderer.invoke('get-sources'),
  startSnip: () => ipcRenderer.send('start-snip'),
  snipComplete: (selection) => ipcRenderer.send('snip-complete', selection),
  closeOverlay: () => ipcRenderer.send('close-overlay'),
  onProcessSnip: (callback) => ipcRenderer.on('process-snip', (_event, value) => callback(value)),
  onBaseScreenshot: (callback) => ipcRenderer.on('base-screenshot', (_event, value) => callback(value)),
  selectDirectory: () => ipcRenderer.invoke('select-directory'),
  saveFile: (data) => ipcRenderer.invoke('save-file', data),
  saveVideo: (buffer) => ipcRenderer.invoke('save-video', buffer),
});

